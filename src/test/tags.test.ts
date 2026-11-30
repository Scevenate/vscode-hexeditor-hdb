/*---------------------------------------------------------
 * Copyright (C) Microsoft Corporation. All rights reserved.
 *--------------------------------------------------------*/

import { expect } from "chai";
import { HexDocumentEdit, HexDocumentEditOp } from "../../shared/hexDocumentModel";
import {
	applyEditsToTags,
	HexTag,
	invertEdit,
	pickDefaultTagColor,
	TagColorPalette,
} from "../../shared/tags";

const tag = (from: number, to: number, color = TagColorPalette[0]): HexTag => ({
	id: `tag-${from}-${to}`,
	from,
	to,
	color,
	caption: "",
});

describe("tags", () => {
	describe("pickDefaultTagColor", () => {
		it("uses A when there are no neighboring tags", () => {
			expect(pickDefaultTagColor([], 0, 4)).to.equal(TagColorPalette[0]);
		});

		it("falls back to B when the preceding tag uses A", () => {
			expect(pickDefaultTagColor([tag(0, 4, TagColorPalette[0])], 4, 8)).to.equal(
				TagColorPalette[1],
			);
		});

		it("falls back to C when both neighbors use A and B", () => {
			const tags = [tag(0, 4, TagColorPalette[0]), tag(8, 12, TagColorPalette[1])];
			expect(pickDefaultTagColor(tags, 4, 8)).to.equal(TagColorPalette[2]);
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
