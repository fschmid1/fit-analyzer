import { expect, it } from "bun:test";
import { addChartHighlight, getChartHighlights } from "./chartHighlightStore";

it("ignores a highlight that a replayed stream adds again", () => {
	const highlight = {
		activityId: "a1",
		startSeconds: 10,
		endSeconds: 20,
		label: "Sprint",
	} as Parameters<typeof addChartHighlight>[0];
	addChartHighlight(highlight);
	addChartHighlight({ ...highlight });
	addChartHighlight({ ...highlight, label: "Second look" });
	expect(getChartHighlights().map((h) => h.label)).toEqual([
		"Sprint",
		"Second look",
	]);
});
