import { describe, expect, it } from "bun:test";
import type { PlanWorkout } from "@fit-analyzer/shared";
import { findPlannedWorkoutForRide } from "./plannedWorkoutMatch.js";

function workout(overrides: Partial<PlanWorkout> = {}): PlanWorkout {
	return {
		id: "w1",
		date: "2026-12-16",
		startTime: "09:00",
		durationMinutes: 90,
		focus: "Sweet Spot 3×12",
		description: null,
		edited: false,
		sport: "Ride",
		steps: [],
		target: "intervalsIcu",
		...overrides,
	};
}

describe("findPlannedWorkoutForRide", () => {
	it("finds the ride planned for the ride's day", () => {
		const match = findPlannedWorkoutForRide([workout()], "2026-12-16T09:04");
		expect(match?.focus).toBe("Sweet Spot 3×12");
	});

	it("ignores workouts planned for another day", () => {
		expect(
			findPlannedWorkoutForRide([workout()], "2026-12-17T09:04"),
		).toBeNull();
	});

	it("ignores a session that is not a ride", () => {
		expect(
			findPlannedWorkoutForRide(
				[workout({ sport: "Run", focus: "Easy 40 min" })],
				"2026-12-16T09:04",
			),
		).toBeNull();
	});

	it("picks the ride whose start is closest when the day holds two", () => {
		const match = findPlannedWorkoutForRide(
			[
				workout({ id: "am", startTime: "07:00", focus: "Morning spin" }),
				workout({ id: "pm", startTime: "17:30", focus: "Evening sets" }),
			],
			"2026-12-16T17:12",
		);
		expect(match?.focus).toBe("Evening sets");
	});

	it("treats a virtual ride as a ride", () => {
		const match = findPlannedWorkoutForRide(
			[workout({ sport: "VirtualRide" })],
			"2026-12-16T09:04",
		);
		expect(match?.id).toBe("w1");
	});

	it("does not stretch to a ride scheduled hours away", () => {
		expect(
			findPlannedWorkoutForRide(
				[
					workout({ id: "am", startTime: "06:00" }),
					workout({ id: "pm", startTime: "18:00" }),
				],
				"2026-12-16T13:00",
			),
		).toBeNull();
	});
});
