/*---------------------------------------------------------
 * Copyright (C) Microsoft Corporation. All rights reserved.
 *--------------------------------------------------------*/

import { expect } from "chai";
import { HexDocumentEdit, HexDocumentEditOp } from "../../shared/hexDocumentModel";
import {
	applyEditsToTags,
	getTagSelectionState,
	HexTag,
	invertEdit,
	isTransparentTagColor,
	overwriteTags,
	pickTagColorAvoidingNeighbors,
	TagColorPalette,
	TagTransparentColor,
} from "../../shared/tags";

const tag = (
	from: number,
	to: number,
	color = TagColorPalette[0],
	caption = "",
): HexTag => ({
	id: `tag-${from}-${to}`,
	from,
	to,
	color,
	caption,
});

describe("tags", () => {
	describe("pickTagColorAvoidingNeighbors", () => {
		it("uses a palette color when there are no neighboring tags", () => {
			expect(pickTagColorAvoidingNeighbors([], 0, 4, () => 0)).to.equal(TagColorPalette[0]);
		});

		it("avoids the closest preceding tag", () => {
			const tags = [tag(0, 4, TagColorPalette[0])];
			expect(pickTagColorAvoidingNeighbors(tags, 4, 8, () => 0)).to.not.equal(TagColorPalette[0]);
		});

		it("avoids both neighbors and picks randomly from the rest", () => {
			const tags = [tag(0, 4, TagColorPalette[0]), tag(8, 12, TagColorPalette[1])];
			// With the two neighbors excluded, the first remaining palette color is
			// chosen when the random source returns zero.
			const remaining = TagColorPalette.filter(
				c => c !== TagColorPalette[0] && c !== TagColorPalette[1],
			);
			expect(pickTagColorAvoidingNeighbors(tags, 4, 8, () => 0)).to.equal(remaining[0]);
		});

		it("skips over untagged gaps to find the closest tags", () => {
			const tags = [tag(0, 2, TagColorPalette[0]), tag(12, 14, TagColorPalette[1])];
			expect(pickTagColorAvoidingNeighbors(tags, 6, 8, () => 0)).to.equal(TagColorPalette[2]);
		});

		it("never returns a transparent color", () => {
			expect(isTransparentTagColor(pickTagColorAvoidingNeighbors([], 0, 4, () => 0))).to.equal(false);
		});
	});

	describe("isTransparentTagColor", () => {
		it("treats the transparent sentinel and empty string as unmarked", () => {
			expect(isTransparentTagColor(TagTransparentColor)).to.equal(true);
			expect(isTransparentTagColor("")).to.equal(true);
		});

		it("treats palette colors as marked", () => {
			for (const color of TagColorPalette) {
				expect(isTransparentTagColor(color)).to.equal(false);
			}
		});
	});

	describe("getTagSelectionState", () => {
		it("reports an untagged range", () => {
			expect(getTagSelectionState([], 0, 4)).to.deep.equal({ kind: "none" });
		});

		it("reports a range fully inside one tag", () => {
			const only = tag(0, 10);
			expect(getTagSelectionState([only], 2, 6)).to.deep.equal({ kind: "single", tag: only });
		});

		it("reports a range that mixes tags and gaps as mixed", () => {
			const tags = [tag(0, 4), tag(8, 12)];
			expect(getTagSelectionState(tags, 2, 10).kind).to.equal("mixed");
		});

		it("reports a range spanning two tags as mixed", () => {
			const tags = [tag(0, 4), tag(4, 8)];
			expect(getTagSelectionState(tags, 0, 8).kind).to.equal("mixed");
		});
	});

	describe("overwriteTags", () => {
		let idCounter = 0;
		const nextId = () => `id-${idCounter++}`;

		beforeEach(() => {
			idCounter = 0;
		});

		it("creates a tag over an untagged range", () => {
			const result = overwriteTags([], nextId, 4, 8, TagColorPalette[0], "hello");
			expect(result).to.have.length(1);
			expect(result[0]).to.include({
				from: 4,
				to: 8,
				color: TagColorPalette[0],
				caption: "hello",
			});
		});

		it("cuts the overlapped parts of an existing tag", () => {
			const existing = [tag(0, 10, TagColorPalette[0])];
			const result = overwriteTags(existing, nextId, 4, 8, TagColorPalette[1], "x").sort(
				(a, b) => a.from - b.from,
			);
			expect(result).to.have.length(3);
			expect(result[0]).to.include({ from: 0, to: 4, color: TagColorPalette[0] });
			expect(result[1]).to.include({
				from: 4,
				to: 8,
				color: TagColorPalette[1],
				caption: "x",
			});
			expect(result[2]).to.include({ from: 8, to: 10, color: TagColorPalette[0] });
		});

		it("replaces a tag that exactly matches the range", () => {
			const existing = [tag(4, 8, TagColorPalette[0])];
			const result = overwriteTags(existing, nextId, 4, 8, TagColorPalette[1], "");
			expect(result).to.have.length(1);
			expect(result[0]).to.include({ from: 4, to: 8, color: TagColorPalette[1] });
		});

		it("merges immediate neighbours with the same color and caption", () => {
			const existing = [
				tag(0, 4, TagColorPalette[0], "same"),
				tag(8, 12, TagColorPalette[0], "same"),
			];
			const result = overwriteTags(existing, nextId, 4, 8, TagColorPalette[0], "same");
			expect(result).to.have.length(1);
			expect(result[0]).to.include({ from: 0, to: 12 });
		});

		it("cascades merges through multiple neighbours", () => {
			const existing = [
				tag(0, 4, TagColorPalette[0]),
				tag(8, 12, TagColorPalette[0]),
				tag(12, 16, TagColorPalette[0]),
			];
			const result = overwriteTags(existing, nextId, 4, 8, TagColorPalette[0], "");
			expect(result).to.have.length(1);
			expect(result[0]).to.include({ from: 0, to: 16 });
		});

		it("does not merge neighbours with a different color or caption", () => {
			const existing = [tag(0, 4, TagColorPalette[0])];
			const result = overwriteTags(existing, nextId, 4, 8, TagColorPalette[1], "");
			expect(result).to.have.length(2);
		});

		it("removes tags in the range without creating an empty tag", () => {
			const existing = [tag(0, 10, TagColorPalette[0])];
			const result = overwriteTags(existing, nextId, 3, 7, TagTransparentColor, "").sort(
				(a, b) => a.from - b.from,
			);
			expect(result).to.have.length(2);
			expect(result[0]).to.include({ from: 0, to: 3 });
			expect(result[1]).to.include({ from: 7, to: 10 });
		});
	});

	describe("applyEditsToTags", () => {
		const insertAt = (offset: number, length: number): HexDocumentEdit => ({
			op: HexDocumentEditOp.Insert,
			offset,
			value: new Uint8Array(length),
		});

		const deleteAt = (offset: number, length: number): HexDocumentEdit => ({
			op: HexDocumentEditOp.Delete,
			offset,
			previous: new Uint8Array(length),
		});

		const replaceAt = (
			offset: number,
			previousLength: number,
			valueLength: number,
		): HexDocumentEdit => ({
			op: HexDocumentEditOp.Replace,
			offset,
			previous: new Uint8Array(previousLength),
			value: new Uint8Array(valueLength),
		});

		it("shifts tags after an insertion", () => {
			const result = applyEditsToTags([tag(10, 20)], [insertAt(0, 3)]);
			expect(result[0]).to.include({ from: 13, to: 23 });
		});

		it("extends tags that contain an insertion", () => {
			const result = applyEditsToTags([tag(10, 20)], [insertAt(15, 2)]);
			expect(result[0]).to.include({ from: 10, to: 22 });
		});

		it("does not swallow bytes inserted exactly at the tag end", () => {
			const result = applyEditsToTags([tag(10, 20)], [insertAt(20, 2)]);
			expect(result[0]).to.include({ from: 10, to: 20 });
		});

		it("shifts tags after a deletion", () => {
			const result = applyEditsToTags([tag(10, 20)], [deleteAt(0, 4)]);
			expect(result[0]).to.include({ from: 6, to: 16 });
		});

		it("shrinks tags that overlap a deletion", () => {
			const result = applyEditsToTags([tag(10, 20)], [deleteAt(12, 5)]);
			expect(result[0]).to.include({ from: 10, to: 15 });
		});

		it("drops tags fully covered by a deletion", () => {
			expect(applyEditsToTags([tag(10, 12)], [deleteAt(10, 2)])).to.have.length(0);
		});

		it("resizes tags covered by a replacement", () => {
			const result = applyEditsToTags([tag(10, 20)], [replaceAt(10, 10, 4)]);
			expect(result[0]).to.include({ from: 10, to: 14 });
		});

		it("restores tag positions when an edit is undone", () => {
			const edits: HexDocumentEdit[] = [insertAt(5, 3)];
			const shifted = applyEditsToTags([tag(10, 20)], edits);
			const restored = applyEditsToTags(shifted, edits.map(invertEdit).reverse());
			expect(restored[0]).to.include({ from: 10, to: 20 });
		});
	});
});
