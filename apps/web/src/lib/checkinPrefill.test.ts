import { describe, expect, it } from "bun:test";
import type { CoachCheckin } from "@fit-analyzer/shared";
import { buildCheckinPrefillPrompt } from "./checkinPrefill.js";

function checkin(overrides: Partial<CoachCheckin> = {}): CoachCheckin {
	return {
		id: "checkin-1",
		kind: "ride_debrief",
		title: "Ride debrief · Threshold 4×8",
		body: "You hit all four efforts, with the last one 8 W above target — good pacing. Next: keep the same target and add 30 s to each rep on Thursday.",
		toolCalls: [],
		subject: { type: "ride", rideKey: "strava:123" },
		status: "unread",
		pushStatus: "none",
		pushedAt: null,
		pushError: null,
		createdAt: "2026-12-16T08:00:00.000Z",
		localDate: "2026-12-16",
		activityId: "activity-1",
		action: { label: "Open activity", to: "/activity/activity-1" },
		...overrides,
	};
}

describe("buildCheckinPrefillPrompt", () => {
	it("references the check-in title, local date and an excerpt of the body", () => {
		const prompt = buildCheckinPrefillPrompt(checkin());
		expect(prompt).toContain("2026-12-16");
		expect(prompt).toContain("Ride debrief · Threshold 4×8");
		expect(prompt).toContain("good pacing");
		expect(prompt).toContain("What should I focus on next?");
	});

	it("caps a long body so the prefilled prompt stays short", () => {
		const prompt = buildCheckinPrefillPrompt(
			checkin({ body: "x".repeat(600) }),
		);
		expect(prompt.length).toBeLessThan(400);
		expect(prompt).toContain("…");
	});
});
