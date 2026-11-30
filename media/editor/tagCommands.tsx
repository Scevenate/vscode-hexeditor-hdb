/*---------------------------------------------------------
 * Copyright (C) Microsoft Corporation. All rights reserved.
 *--------------------------------------------------------*/

import React, { useEffect, useRef } from "react";
import { useRecoilValue } from "recoil";
import { MessageType } from "../../shared/protocol";
import { pickDefaultTagColor } from "../../shared/tags";
import { Range } from "../../shared/util/range";
import { useDisplayContext } from "./dataDisplayContext";
import * as select from "./state";
import { messageHandler, registerHandler } from "./state";

/**
 * Headless component that translates tag-related extension host commands
 * (triggered from the native context menu) into tag messages.
 *
 * The extension host doesn't know the selected range, so tag creation and
 * removal are resolved here where the selection is available. New tags always
 * use a default color and an empty caption; they can be edited afterwards in
 * the data inspector.
 */
export const TagCommands: React.FC = () => {
	const ctx = useDisplayContext();
	const tags = useRecoilValue(select.tags);
	const tagsRef = useRef(tags);
	tagsRef.current = tags;

	useEffect(() => {
		registerHandler(MessageType.AddTagAtSelection, () => {
			const ranges = ctx.getSelectionRanges();
			let from: number;
			let to: number;
			if (ranges.length > 0) {
				from = Math.min(...ranges.map(r => r.start));
				to = Math.max(...ranges.map(r => r.end));
			} else if (ctx.focusedElement) {
				from = ctx.focusedElement.byte;
				to = from + 1;
			} else {
				return;
			}

			if (to <= from) {
				return;
			}

			messageHandler.sendEvent({
				type: MessageType.AddTag,
				from,
				to,
				color: pickDefaultTagColor(tagsRef.current, from, to),
				caption: "",
			});
		});

		registerHandler(MessageType.RemoveTagAtSelection, () => {
			const ranges = ctx.getSelectionRanges();
			if (ranges.length === 0) {
				const focused = ctx.focusedElement?.byte;
				if (focused === undefined) {
					return;
				}
				ranges.push(new Range(focused, focused + 1));
			}

			for (const tag of tagsRef.current) {
				if (ranges.some(r => tag.from < r.end && tag.to > r.start)) {
					messageHandler.sendEvent({ type: MessageType.RemoveTag, id: tag.id });
				}
			}
		});
		// Registered once for the lifetime of the webview.
	}, []);

	return null;
};
