/*---------------------------------------------------------
 * Copyright (C) Microsoft Corporation. All rights reserved.
 *--------------------------------------------------------*/

import React, { useEffect, useRef } from "react";
import { useRecoilValue } from "recoil";
import { MessageType } from "../../shared/protocol";
import { pickTagColorAvoidingNeighbors, TagTransparentColor } from "../../shared/tags";
import { Range } from "../../shared/util/range";
import { useDisplayContext } from "./dataDisplayContext";
import * as select from "./state";
import { messageHandler, registerHandler } from "./state";

/**
 * Headless component that translates tag-related extension host commands
 * (triggered from the native context menu) into tag messages.
 *
 * The extension host doesn't know the selected range, so tag creation and
 * removal are resolved here where the selection is available. Both commands
 * overwrite the tags in the selected ranges: "add" paints the range with a new
 * empty caption and an unused color, while "delete" paints it fully transparent
 * (which removes the tags there).
 */
export const TagCommands: React.FC = () => {
	const ctx = useDisplayContext();
	const tags = useRecoilValue(select.tags);
	const tagsRef = useRef(tags);
	tagsRef.current = tags;

	useEffect(() => {
		const getSelectedRanges = (): Range[] => {
			const ranges = ctx.getSelectionRanges();
			if (ranges.length > 0) {
				return ranges;
			}
			const focused = ctx.focusedElement?.byte;
			return focused === undefined ? [] : [Range.single(focused)];
		};

		registerHandler(MessageType.AddTagAtSelection, () => {
			for (const range of getSelectedRanges()) {
				if (range.end <= range.start) {
					continue;
				}
				messageHandler.sendEvent({
					type: MessageType.SetTagRange,
					from: range.start,
					to: range.end,
					color: pickTagColorAvoidingNeighbors(tagsRef.current, range.start, range.end),
					caption: "",
				});
			}
		});

		registerHandler(MessageType.RemoveTagAtSelection, () => {
			for (const range of getSelectedRanges()) {
				if (range.end <= range.start) {
					continue;
				}
				messageHandler.sendEvent({
					type: MessageType.SetTagRange,
					from: range.start,
					to: range.end,
					color: TagTransparentColor,
					caption: "",
				});
			}
		});
		// Registered once for the lifetime of the webview.
	}, []);

	return null;
};
