/*---------------------------------------------------------
 * Copyright (C) Microsoft Corporation. All rights reserved.
 *--------------------------------------------------------*/

import { HexDocumentEdit, HexDocumentEditOp } from "./hexDocumentModel";

/**
 * A user-created annotation ("tag") on a range of bytes in the document.
 *
 * Offsets are expressed in the edited offset space, i.e. they account for
 * unsaved edits, and are updated as the document is edited.
 */
export interface HexTag {
	/** Stable identifier for the tag. */
	id: string;
	/** Inclusive starting byte offset. */
	from: number;
	/** Exclusive ending byte offset. */
	to: number;
	/** CSS color used to render the tag. */
	color: string;
	/** User-provided caption, may be empty. */
	caption: string;
}

/** Version of the `.hdb` tag file format. */
export const TAG_FILE_VERSION = 1;

/**
 * Default palette used when a tag is created. `A` is preferred, `B` and `C`
 * are fallbacks used to avoid adjacent segments sharing a color.
 */
export const TagColorPalette: readonly string[] = [
	"#3B7DDD", // A
	"#3FA45B", // B
	"#C8842B", // C
];

/**
 * Storage shape of a `.hdb` file. Additional fields may be added in future
 * versions; unknown fields should be preserved where practical.
 */
export interface ITagFile {
	version: number;
	tags: HexTag[];
}

/** Type guard for a persisted tag object. */
export const isHexTag = (value: unknown): value is HexTag => {
	if (!value || typeof value !== "object") {
		return false;
	}
	const t = value as Record<string, unknown>;
	return (
		typeof t.id === "string" &&
		typeof t.from === "number" &&
		typeof t.to === "number" &&
		typeof t.color === "string" &&
		typeof t.caption === "string"
	);
};

/**
 * Chooses a default color for a new tag. Prefers palette entry A, falling
 * back to B and C if the immediately adjacent tags already use it, so that
 * neighboring segments stay visually distinct.
 */
export const pickDefaultTagColor = (
	tags: readonly HexTag[],
	from: number,
	to: number,
): string => {
	const before = tags.find(t => t.to === from);
	const after = tags.find(t => t.from === to);
	const used = new Set<string>();
	if (before) {
		used.add(before.color);
	}
	if (after) {
		used.add(after.color);
	}
	for (const color of TagColorPalette) {
		if (!used.has(color)) {
			return color;
		}
	}
	return TagColorPalette[0];
};

/**
 * Sorts tags by their ending offset (ascending). The renderer relies on this
 * ordering to binary-search visible ranges.
 */
export const sortTags = (tags: HexTag[]): HexTag[] =>
	tags.sort((a, b) => a.to - b.to || a.from - b.from);

/** Returns the tag containing the given byte offset, if any. */
export const findTagAt = (tags: readonly HexTag[], offset: number): HexTag | undefined =>
	tags.find(t => offset >= t.from && offset < t.to);

/**
 * Applies a single edit's effect to a tag range. Returns `undefined` if the
 * edit consumed the tag entirely.
 */
export const applyEditToTag = (tag: HexTag, edit: HexDocumentEdit): HexTag | undefined => {
	const start = edit.offset;
	let { from, to } = tag;

	if (edit.op === HexDocumentEditOp.Insert) {
		const n = edit.value.byteLength;
		if (from >= start) {
			from += n;
		}
		if (to > start) {
			to += n;
		}
	} else if (edit.op === HexDocumentEditOp.Delete) {
		const m = edit.previous.byteLength;
		const end = start + m;
		if (from >= end) {
			from -= m;
		} else if (from > start) {
			from = start;
		}
		if (to >= end) {
			to -= m;
		} else if (to > start) {
			to = start;
		}
	} else {
		// Replace: the range [start, start + previous.length) becomes
		// [start, start + value.length).
		const m = edit.previous.byteLength;
		const n = edit.value.byteLength;
		const end = start + m;
		const delta = n - m;
		if (from >= end) {
			from += delta;
		} else if (from > start) {
			from = start;
		}
		if (to >= end) {
			to += delta;
		} else if (to > start) {
			to = start + n;
		}
	}

	if (to <= from) {
		return undefined;
	}
	return from === tag.from && to === tag.to ? tag : { ...tag, from, to };
};

/**
 * Applies a chronological list of edits to a set of tags, returning the
 * updated (and re-sorted) list.
 */
export const applyEditsToTags = (
	tags: readonly HexTag[],
	edits: readonly HexDocumentEdit[],
): HexTag[] => {
	if (edits.length === 0) {
		return tags.slice();
	}

	const out: HexTag[] = [];
	for (const tag of tags) {
		let current: HexTag | undefined = tag;
		for (const edit of edits) {
			if (!current) {
				break;
			}
			current = applyEditToTag(current, edit);
		}
		if (current) {
			out.push(current);
		}
	}

	return sortTags(out);
};

/** Returns the inverse of an edit, used to reverse its effect on tags. */
export const invertEdit = (edit: HexDocumentEdit): HexDocumentEdit => {
	if (edit.op === HexDocumentEditOp.Insert) {
		return { offset: edit.offset, op: HexDocumentEditOp.Delete, previous: edit.value };
	} else if (edit.op === HexDocumentEditOp.Delete) {
		return { offset: edit.offset, op: HexDocumentEditOp.Insert, value: edit.previous };
	} else {
		return {
			offset: edit.offset,
			op: HexDocumentEditOp.Replace,
			value: edit.previous,
			previous: edit.value,
		};
	}
};
