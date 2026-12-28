import type { ChartHighlight, ToolStreamChunk } from "@fit-analyzer/shared";
import { addChartHighlight } from "../../lib/chartHighlightStore";
import { notifyProfileChanged } from "../../lib/profileStore";

const PROFILE_TOOLS = new Set(["update_profile", "set_zones", "reset_zones"]);

function isHighlight(display: unknown): display is ChartHighlight {
	const d = display as Partial<ChartHighlight> | null;
	return (
		typeof d?.startSeconds === "number" &&
		typeof d.endSeconds === "number" &&
		d.startSeconds >= 0 &&
		d.endSeconds >= d.startSeconds
	);
}

/** Carry a finished tool call over to the parts of the app outside the chat. */
export function applyToolSideEffects(chunk: ToolStreamChunk): void {
	if (chunk.error) return;
	if (PROFILE_TOOLS.has(chunk.toolName)) notifyProfileChanged();
	if (chunk.toolName !== "highlight_chart" || !chunk.display) return;

	if (!isHighlight(chunk.display)) {
		console.warn(
			"Malformed highlight_chart display — skipping:",
			chunk.display,
		);
		return;
	}
	const { activityId, startSeconds, endSeconds, label, color } = chunk.display;
	addChartHighlight({ activityId, startSeconds, endSeconds, label, color });
}
