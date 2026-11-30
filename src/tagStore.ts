// Copyright (c) Microsoft Corporation.
// Licensed under the MIT license.

import * as vscode from "vscode";
import { HexDocumentEdit } from "../shared/hexDocumentModel";
import {
	applyEditsToTags,
	findTagAt,
	HexTag,
	isHexTag,
	ITagFile,
	pickDefaultTagColor,
	sortTags,
	TAG_FILE_VERSION,
} from "../shared/tags";
import { Disposable } from "./dispose";

const FILE_SUFFIX = ".hdb";
const SAVE_DEBOUNCE_MS = 400;

/**
 * In-memory fallback for documents that can't have a sidecar written next to
 * them (untitled files, read-only or virtual file systems).
 */
const memoryStore = new Map<string, HexTag[]>();

let idCounter = 0;
const createTagId = (): string =>
	`tag-${Date.now().toString(36)}-${(idCounter++).toString(36)}-${Math.random()
		.toString(36)
		.slice(2, 8)}`;

/** Gets the `.hdb` sidecar URI for a document, if one should be used. */
export const getSidecarUri = (uri: vscode.Uri): vscode.Uri | undefined => {
	// Untitled files have no location, and the hex diff view is read-only and
	// shouldn't create sidecars next to the compared files.
	if (uri.scheme === "untitled" || uri.scheme === "hexdiff") {
		return undefined;
	}
	// Strip any query (e.g. diff/baseAddress tokens) from the sidecar path.
	return uri.with({ path: uri.path + FILE_SUFFIX, query: "" });
};

/**
 * Loads, mutates and persists the tags for a single hex document. Persistence
 * happens in a sidecar `.hdb` file, falling back to session-only memory when
 * the file can't be written.
 */
export class TagStore extends Disposable {
	private tags: HexTag[] = [];
	private dirty = false;
	private saveTimer: ReturnType<typeof setTimeout> | undefined;
	private warnedWriteFailure = false;

	private readonly _onDidChange = this._register(new vscode.EventEmitter<void>());
	/** Fired whenever the tag list changes. */
	public readonly onDidChange = this._onDidChange.event;

	private constructor(
		private readonly uri: vscode.Uri,
		private readonly sidecar: vscode.Uri | undefined,
	) {
		super();
	}

	public static async create(uri: vscode.Uri): Promise<TagStore> {
		const store = new TagStore(uri, getSidecarUri(uri));
		await store.load();
		return store;
	}

	/** Creates a session-only store that never touches the file system. */
	public static inMemory(uri: vscode.Uri): TagStore {
		return new TagStore(uri, undefined);
	}

	/** All tags, sorted by their ending offset. */
	public get all(): readonly HexTag[] {
		return this.tags;
	}

	/** Returns the tag containing the given byte, if any. */
	public findAt(offset: number): HexTag | undefined {
		return findTagAt(this.tags, offset);
	}

	/** Adds a tag for the given range and returns it. */
	public add(from: number, to: number, color?: string, caption = ""): HexTag {
		if (to < from) {
			[from, to] = [to, from];
		}
		const tag: HexTag = {
			id: createTagId(),
			from,
			to,
			color: color ?? pickDefaultTagColor(this.tags, from, to),
			caption,
		};
		this.tags = sortTags([...this.tags, tag]);
		this.changed();
		return tag;
	}

	/** Updates the color and/or caption of an existing tag. */
	public update(id: string, changes: { color?: string; caption?: string }): boolean {
		const tag = this.tags.find(t => t.id === id);
		if (!tag) {
			return false;
		}
		if (changes.color !== undefined) {
			tag.color = changes.color;
		}
		if (changes.caption !== undefined) {
			tag.caption = changes.caption;
		}
		this.changed();
		return true;
	}

	/** Removes a tag by id. */
	public remove(id: string): boolean {
		const next = this.tags.filter(t => t.id !== id);
		if (next.length === this.tags.length) {
			return false;
		}
		this.tags = next;
		this.changed();
		return true;
	}

	/** Removes the tag containing the given byte, if any. */
	public removeAt(offset: number): boolean {
		const tag = findTagAt(this.tags, offset);
		return tag ? this.remove(tag.id) : false;
	}

	/** Removes all tags. */
	public removeAll(): boolean {
		if (this.tags.length === 0) {
			return false;
		}
		this.tags = [];
		this.changed();
		return true;
	}

	/**
	 * Shifts tag ranges to reflect a chronological list of edits made to the
	 * document.
	 */
	public applyEdits(edits: readonly HexDocumentEdit[]): void {
		if (edits.length === 0 || this.tags.length === 0) {
			return;
		}
		this.tags = applyEditsToTags(this.tags, edits);
		this.changed();
	}

	public override dispose(): void {
		this.flushSync();
		super.dispose();
	}

	/** Persists any pending changes immediately. */
	public async flush(): Promise<void> {
		if (this.saveTimer) {
			clearTimeout(this.saveTimer);
			this.saveTimer = undefined;
		}
		if (!this.dirty) {
			return;
		}
		this.dirty = false;
		if (!this.sidecar) {
			memoryStore.set(this.uri.toString(), this.tags.slice());
			return;
		}
		const file: ITagFile = { version: TAG_FILE_VERSION, tags: this.tags };
		try {
			await vscode.workspace.fs.writeFile(
				this.sidecar,
				new TextEncoder().encode(JSON.stringify(file, null, 2)),
			);
		} catch {
			this.writeToMemory();
			if (!this.warnedWriteFailure) {
				this.warnedWriteFailure = true;
				vscode.window.showWarningMessage(
					vscode.l10n.t(
						"Hex Editor: unable to write the tags file. Tags will only be kept for this session.",
					),
				);
			}
		}
	}

	private flushSync(): void {
		if (!this.dirty) {
			return;
		}
		this.dirty = false;
		this.writeToMemory();
		if (this.sidecar) {
			// Best effort; the async flush is preferred when possible.
			const file: ITagFile = { version: TAG_FILE_VERSION, tags: this.tags };
			void Promise.resolve(
				vscode.workspace.fs.writeFile(
					this.sidecar,
					new TextEncoder().encode(JSON.stringify(file, null, 2)),
				),
			).catch(() => this.writeToMemory());
		}
	}

	private writeToMemory(): void {
		memoryStore.set(this.uri.toString(), this.tags.slice());
	}

	private async load(): Promise<void> {
		const fallback = memoryStore.get(this.uri.toString());
		if (!this.sidecar) {
			this.tags = fallback ? sortTags(fallback.slice()) : [];
			return;
		}
		try {
			const bytes = await vscode.workspace.fs.readFile(this.sidecar);
			const parsed = JSON.parse(new TextDecoder().decode(bytes)) as Partial<ITagFile>;
			if (parsed && Array.isArray(parsed.tags)) {
				this.tags = sortTags(parsed.tags.filter(isHexTag).map(t => ({ ...t })));
			}
		} catch {
			// Missing or unreadable sidecar: start empty (or from memory fallback).
			this.tags = fallback ? sortTags(fallback.slice()) : [];
		}
	}

	private changed(): void {
		this._onDidChange.fire();
		this.dirty = true;
		if (!this.sidecar) {
			this.writeToMemory();
			return;
		}
		if (this.saveTimer) {
			clearTimeout(this.saveTimer);
		}
		this.saveTimer = setTimeout(() => void this.flush(), SAVE_DEBOUNCE_MS);
	}
}
