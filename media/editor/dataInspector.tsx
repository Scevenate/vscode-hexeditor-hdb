import React, { Suspense, useEffect, useMemo, useState } from "react";
import { useRecoilValue } from "recoil";
import { Endianness, MessageType } from "../../shared/protocol";
import { findTagAt, TagColorPalette } from "../../shared/tags";
import { FocusedElement, getDataCellElement, useDisplayContext } from "./dataDisplayContext";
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

	useEffect(() => {
		const disposable = ctx.onDidFocus(focused => {
			if (!inspected) {
				onInspecting?.(true);
			}
			if (focused) {
				setInspected(focused);
			}
		});
		return () => disposable.dispose();
	}, []);

	if (!inspected) {
		return null;
	}

	return (
		<Suspense fallback={null}>
			<InspectorContents columns={2} offset={inspected.byte} editable />
		</Suspense>
	);
};

const lookahead = 16;

/** Inner contents of the data inspector, reused between the hover and aside inspector views. */
const InspectorContents: React.FC<{
	offset: number;
	columns: number;
	editable?: boolean;
}> = ({ offset, columns, editable }) => {
	const defaultEndianness = useRecoilValue(select.editorSettings).defaultEndianness;
	const [endianness, setEndianness] = usePersistedState("endianness", defaultEndianness);
	const target = useFileBytes(offset, lookahead);
	const dv = new DataView(target.buffer);
	const le = endianness === Endianness.Little;

	return (
		<>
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
			{editable && <TagEditor offset={offset} />}
			<EndiannessToggle endianness={endianness} setEndianness={setEndianness} />
		</>
	);
};

/**
 * Inline editor for the tag covering the inspected byte. Lets the user change
 * its caption and color.
 */
const TagEditor: React.FC<{ offset: number }> = ({ offset }) => {
	const tags = useRecoilValue(select.tags);
	const tag = useMemo(() => findTagAt(tags, offset), [tags, offset]);
	const [caption, setCaption] = useState(tag?.caption ?? "");

	// Keep the local caption in sync when a different tag is inspected.
	const tagId = tag?.id;
	const tagCaption = tag?.caption;
	useEffect(() => {
		setCaption(tagCaption ?? "");
	}, [tagId, tagCaption]);

	if (!tag) {
		return null;
	}

	const commitCaption = () => {
		if (caption !== tag.caption) {
			select.messageHandler.sendEvent({
				type: MessageType.UpdateTag,
				id: tag.id,
				caption,
			});
		}
	};

	return (
		<div className={style.tagEditor}>
			<div className={style.tagEditorRow}>
				<span className={style.tagSwatch} style={{ background: tag.color }} aria-hidden />
				<VsTextField
					className={style.tagCaptionInput}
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
			</div>
			<div className={style.tagColorSwatches}>
				{TagColorPalette.map(color => (
					<button
						key={color}
						type="button"
						className={clsx(
							style.tagColorButton,
							color === tag.color && style.tagColorButtonActive,
						)}
						style={{ background: color }}
						title={color}
						aria-label={`Tag color ${color}`}
						onClick={() =>
							select.messageHandler.sendEvent({
								type: MessageType.UpdateTag,
								id: tag.id,
								color,
							})
						}
					/>
				))}
			</div>
		</div>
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
