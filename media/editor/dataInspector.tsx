import React, { Suspense, useEffect, useMemo, useState } from "react";
import { useRecoilValue } from "recoil";
import { Endianness, MessageType } from "../../shared/protocol";
import { getTagSelectionState, TagColorChoices, TagTransparentColor } from "../../shared/tags";
import {
	DisplayContext,
	FocusedElement,
	getDataCellElement,
	useDisplayContext,
} from "./dataDisplayContext";
import _style from "./dataInspector.css";
import { inspectableTypes } from "./dataInspectorProperties";
import { useFileBytes, usePersistedState } from "./hooks";
import * as select from "./state";
import { strings } from "./strings";
import { clsx, throwOnUndefinedAccessInDev } from "./util";
import { VsTextField, VsTooltipPopover } from "./vscodeUi";

const style = throwOnUndefinedAccessInDev(_style);

/** Component that shows a data inspector when bytes are hovered. */
export const DataInspectorHover: React.FC = () => {
	const ctx = useDisplayContext();
	const [inspected, setInspected] = useState<FocusedElement>();
	const anchor = useMemo(() => inspected && getDataCellElement(inspected), [inspected]);

	useEffect(() => {
		let hoverTimeout: NodeJS.Timeout | undefined;

		const disposable = ctx.onDidHover(target => {
			if (hoverTimeout) {
				clearTimeout(hoverTimeout);
				hoverTimeout = undefined;
			}
			if (target && ctx.isSelecting === undefined) {
				setInspected(undefined);
				hoverTimeout = setTimeout(() => setInspected(target), 500);
			}
		});

		return () => disposable.dispose();
	}, []);

	if (!inspected || !anchor) {
		return null;
	}

	return (
		<VsTooltipPopover anchor={anchor} hide={() => setInspected(undefined)} visible={true}>
			<Suspense fallback={strings.loadingDotDotDot}>
				<InspectorContents columns={4} offset={inspected.byte} />
			</Suspense>
		</VsTooltipPopover>
	);
};

/** Data inspector view shown to the right hand side of the hex editor. */
export const DataInspectorAside: React.FC<{ onInspecting?(isInspecting: boolean): void }> = ({
	onInspecting,
}) => {
	const ctx = useDisplayContext();
	const [inspected, setInspected] = useState<FocusedElement | undefined>(ctx.focusedElement);
	const [selection, setSelection] = useState(() => getSelectionRange(ctx));

	useEffect(() => {
		const disposable = ctx.onDidFocus(focused => {
			if (!inspected) {
				onInspecting?.(true);
			}
			if (focused) {
				setInspected(focused);
			}
			setSelection(getSelectionRange(ctx));
		});
		const selectionDisposable = ctx.onDidChangeAnySelection(() => {
			setSelection(getSelectionRange(ctx));
		});
		return () => {
			disposable.dispose();
			selectionDisposable.dispose();
		};
	}, []);

	if (!inspected) {
		return null;
	}

	return (
		<Suspense fallback={null}>
			<InspectorContents
				columns={2}
				offset={inspected.byte}
				editable
				selection={selection}
			/>
		</Suspense>
	);
};

/** Combines the selected ranges into a single bounding range, if any. */
const getSelectionRange = (ctx: DisplayContext): { from: number; to: number } | undefined => {
	const ranges = ctx.getSelectionRanges();
	if (ranges.length > 0) {
		let from = Infinity;
		let to = -Infinity;
		for (const range of ranges) {
			from = Math.min(from, range.start);
			to = Math.max(to, range.end);
		}
		return { from, to };
	}

	const focused = ctx.focusedElement;
	return focused ? { from: focused.byte, to: focused.byte + 1 } : undefined;
};

const lookahead = 16;

/** Inner contents of the data inspector, reused between the hover and aside inspector views. */
const InspectorContents: React.FC<{
	offset: number;
	columns: number;
	editable?: boolean;
	selection?: { from: number; to: number };
}> = ({ offset, columns, editable, selection }) => {
	const defaultEndianness = useRecoilValue(select.editorSettings).defaultEndianness;
	const [endianness, setEndianness] = usePersistedState("endianness", defaultEndianness);
	const target = useFileBytes(offset, lookahead);
	const dv = new DataView(target.buffer);
	const le = endianness === Endianness.Little;

	return (
		<>
			{ 
				// Editable is false when reused in hover
				editable && selection && <TagEditor from={selection.from} to={selection.to} />
			}
			<dl className={style.types} style={{ gridTemplateColumns: "max-content ".repeat(columns) }}>
				{inspectableTypes.map(({ label, convert, minBytes }) => (
					<React.Fragment key={label}>
						<dt>{label}</dt>
						<dd>
							{target.length < minBytes ? (
								<span style={{ opacity: 0.8 }}>End of File</span>
							) : (
								convert(dv, le)
							)}
						</dd>
					</React.Fragment>
				))}
			</dl>
			<EndiannessToggle endianness={endianness} setEndianness={setEndianness} />
		</>
	);
};

/**
 * Inline editor for the tag covering the selected bytes. Color and caption are
 * presented as attributes of the selection:
 *
 * - an untagged selection shows an enabled, empty caption and the transparent
 *   color selected;
 * - a selection entirely within one tag mirrors that tag's caption and color;
 * - a mixed selection shows an empty caption and no color selected.
 *
 * Editing either attribute overwrites the tags in the selection with a tag
 * carrying the new values (see {@link overwriteTags}).
 */
const TagEditor: React.FC<{ from: number; to: number }> = ({ from, to }) => {
	const tags = useRecoilValue(select.tags);
	const state = useMemo(() => getTagSelectionState(tags, from, to), [tags, from, to]);
	const uniformTag = state.kind === "single" ? state.tag : undefined;
	const [caption, setCaption] = useState(uniformTag?.caption ?? "");

	// Keep the local caption in sync when the inspected selection changes.
	const uniformId = uniformTag?.id;
	const uniformCaption = uniformTag?.caption;
	useEffect(() => {
		setCaption(uniformCaption ?? "");
	}, [uniformId, uniformCaption, from, to]);

	const commit = (changes: { color?: string; caption?: string }) => {
		const color = changes.color ?? uniformTag?.color ?? TagTransparentColor;
		const nextCaption = changes.caption ?? caption;
		if (uniformTag && color === uniformTag.color && nextCaption === uniformTag.caption) {
			return;
		}
		select.messageHandler.sendEvent({
			type: MessageType.SetTagRange,
			from,
			to,
			color,
			caption: nextCaption,
		});
	};

	const commitCaption = () => {
		if (caption !== (uniformTag?.caption ?? "")) {
			commit({ caption });
		}
	};

	const activeColor =
		state.kind === "single"
			? state.tag.color
			: state.kind === "none"
				? TagTransparentColor
				: undefined;

	return (
		<dl className={style.tagEditor}>
			<dt>Caption</dt>
			<dd>
				<VsTextField
					outerClassName={style.tagCaptionInput}
					value={caption}
					placeholder="Tag caption"
					aria-label="Tag caption"
					onChange={evt => setCaption(evt.target.value)}
					onBlur={commitCaption}
					onKeyDown={evt => {
						if (evt.key === "Enter") {
							evt.currentTarget.blur();
						}
					}}
				/>
			</dd>
			<dt>Color</dt>
			<dd>
				<div className={style.tagColorSwatches}>
					{TagColorChoices.map(color => (
						<button
							key={color}
							type="button"
							className={clsx(
								style.tagColorButton,
								color === TagTransparentColor && style.tagColorButtonTransparent,
								color === activeColor && style.tagColorButtonActive,
							)}
							style={color === TagTransparentColor ? undefined : { background: color }}
							title={color === TagTransparentColor ? "No color" : color}
							aria-label={`Tag color ${color}`}
							onClick={() => {
								if (color !== activeColor) {
									commit({ color });
								}
							}}
						/>
					))}
				</div>
			</dd>
		</dl>
	);
};

/** Controlled checkbox that toggles between little and big endian. */
const EndiannessToggle: React.FC<{
	endianness: Endianness;
	setEndianness: (e: Endianness) => void;
}> = ({ endianness, setEndianness }) => (
	<div className={style.endiannessToggleContainer}>
		<input
			type="checkbox"
			id="endian-checkbox"
			checked={endianness === Endianness.Little}
			onChange={evt => setEndianness(evt.target.checked ? Endianness.Little : Endianness.Big)}
		/>
		<label htmlFor="endian-checkbox">{strings.littleEndian}</label>
	</div>
);
