import type { ChartHighlight } from "@fit-analyzer/shared";

type Listener = (highlights: ChartHighlight[]) => void;

let highlights: ChartHighlight[] = [];
let listeners: Listener[] = [];

export function getChartHighlights(): ChartHighlight[] {
	return [...highlights];
}

/** Reattaching to a coach run replays its chunks, so a known highlight is ignored. */
export function addChartHighlight(highlight: ChartHighlight): void {
	const known = highlights.some(
		(h) =>
			h.activityId === highlight.activityId &&
			h.startSeconds === highlight.startSeconds &&
			h.endSeconds === highlight.endSeconds &&
			h.label === highlight.label,
	);
	if (known) return;
	highlights = [...highlights, highlight];
	for (const fn of listeners) fn([...highlights]);
}

export function subscribeChartHighlights(fn: Listener): () => void {
	listeners.push(fn);
	return () => {
		listeners = listeners.filter((l) => l !== fn);
	};
}
