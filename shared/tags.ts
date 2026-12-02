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
 * Default palette used when a tag is created. The first color is preferred; the
 * remaining colors are fallbacks used to avoid adjacent segments sharing a
 * color.
 *
 * Based on the Okabe-Ito color-universal-design palette
 * (https://jfly.uni-koeln.de/color/), which stays mutually distinguishable for
 * people with the common forms of color vision deficiency. The black member of
 * that palette is omitted because it is not a useful highlight.
 */
export const TagColorPalette: readonly string[] = [
	"#0072B2", // blue
	"#D55E00", // vermillion
	"#009E73", // bluish green
	"#E69F00", // orange
	"#CC79A7", // reddish purple
	"#56B4E9", // sky blue
	"#F0E442", // yellow
];

/**
 * Sentinel color meaning a tag has no visual marking on the hex view. Like an
 * empty caption this is a first-class state: the tag still exists (and can
 * still carry a caption) but is not highlighted in the main editor.
 */
export const TagTransparentColor = "transparent";

/** Returns true if the given color produces no marking on the hex view. */
export const isTransparentTagColor = (color: string): boolean =>
	color === TagTransparentColor || color === "";

/** Colors offered by the tag editor: a "none" option followed by the palette. */
export const TagColorChoices: readonly string[] = [TagTransparentColor, ...TagColorPalette];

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
 * Returns the tag whose start is closest before (or overlapping the start of)
 * the given offset. Unlike a strict neighbour this skips over untagged gaps,
 * which is what "closest former tag" means for color selection.
 */
export const closestFormerTag = (
	tags: readonly HexTag[],
	from: number,
): HexTag | undefined => {
	let best: HexTag | undefined;
	for (const tag of tags) {
		if (tag.from >= from) {
			continue;
		}
		if (!best || tag.from > best.from) {
			best = tag;
		}
	}
	return best;
};

/**
 * Returns the tag whose end is closest after (or overlapping the end of) the
 * given offset, skipping untagged gaps.
 */
export const closestLaterTag = (tags: readonly HexTag[], to: number): HexTag | undefined => {
	let best: HexTag | undefined;
	for (const tag of tags) {
		if (tag.to <= to) {
			continue;
		}
		if (!best || tag.to < best.to) {
			best = tag;
		}
	}
	return best;
};

/**
 * Picks a color for a newly created tag spanning [from, to). The color differs
 * from the closest preceding and following tags (which may not be immediate),
 * is never transparent, and is chosen randomly from the remaining palette.
 */
export const pickTagColorAvoidingNeighbors = (
	tags: readonly HexTag[],
	from: number,
	to: number,
	random: () => number = Math.random,
): string => {
	const used = new Set<string>();
	const before = closestFormerTag(tags, from);
	const after = closestLaterTag(tags, to);
	if (before) {
		used.add(before.color);
	}
	if (after) {
		used.add(after.color);
	}

	const choices = TagColorPalette.filter(color => !used.has(color) && !isTransparentTagColor(color));
	const pool = choices.length > 0 ? choices : TagColorPalette;
	const index = Math.min(pool.length - 1, Math.floor(random() * pool.length));
	return pool[index];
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

/** Returns the tags overlapping the [from, to) range, in their current order. */
export const tagsOverlapping = (
	tags: readonly HexTag[],
	from: number,
	to: number,
): HexTag[] => tags.filter(tag => tag.to > from && tag.from < to);

/** Describes how tags cover a selected byte range. */
export type TagSelectionState =
	/** No selected byte belongs to a tag. */
	| { kind: "none" }
	/** Every selected byte belongs to the same tag. */
	| { kind: "single"; tag: HexTag }
	/** The selection mixes tagged and untagged bytes, or multiple tags. */
	| { kind: "mixed" };

/** Classifies how the given [from, to) range is covered by tags. */
export const getTagSelectionState = (
	tags: readonly HexTag[],
	from: number,
	to: number,
): TagSelectionState => {
	const overlapping = tagsOverlapping(tags, from, to);
	if (overlapping.length === 0) {
		return { kind: "none" };
	}
	if (overlapping.length === 1) {
		const [tag] = overlapping;
		if (tag.from <= from && tag.to >= to) {
			return { kind: "single", tag };
		}
	}
	return { kind: "mixed" };
};

/**
 * Creates a tag spanning [from, to) with the given color and caption,
 * overwriting any tags already in that range. Existing tags are cut down to
 * their non-overlapping parts rather than kept whole, so that color and caption
 * behave like attributes of individual bytes. Neighbouring tags sharing the new
 * tag's color and caption are merged (possibly cascading).
 *
 * When the new tag would be completely invisible (no caption and a transparent
 * color) no tag is created and the tags in the range are simply removed.
 */
export const overwriteTags = (
	tags: readonly HexTag[],
	createId: () => string,
	from: number,
	to: number,
	color: string,
	caption: string,
): HexTag[] => {
	if (to < from) {
		[from, to] = [to, from];
	}
	if (from === to) {
		return tags.slice();
	}

	let next = from;
	let end = to;
	const out: HexTag[] = [];
	for (const tag of tags) {
		if (tag.to <= next || tag.from >= end) {
			out.push(tag);
			continue;
		}
		if (tag.from < next) {
			out.push({ ...tag, id: createId(), to: next });
		}
		if (tag.to > end) {
			out.push({ ...tag, id: createId(), from: end });
		}
	}

	if (isTransparentTagColor(color) && caption === "") {
		return sortTags(out);
	}

	// Merge with adjacent tags that share the same color and caption. Merging
	// can cascade as neighbours become adjacent, so keep going until settled.
	let merged = true;
	while (merged) {
		merged = false;
		const left = out.findIndex(
			t => t.to === next && t.color === color && t.caption === caption,
		);
		if (left !== -1) {
			next = out[left].from;
			out.splice(left, 1);
			merged = true;
		}
		const right = out.findIndex(
			t => t.from === end && t.color === color && t.caption === caption,
		);
		if (right !== -1) {
			end = out[right].to;
			out.splice(right, 1);
			merged = true;
		}
	}

	out.push({ id: createId(), from: next, to: end, color, caption });
	return sortTags(out);
};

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
