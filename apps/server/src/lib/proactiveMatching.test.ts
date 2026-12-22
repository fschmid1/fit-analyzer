import { describe, expect, it } from "bun:test";
import type { PlanWorkout } from "@fit-analyzer/shared";
import {
	computeRideReference,
	findUnmatchedPlannedWorkouts,
	rideWallClock,
	sportsEquivalent,
} from "./proactiveMatching.js";
import { findPlannedWorkoutForRide } from "./plannedWorkoutMatch.js";

function workout(overrides: Partial<PlanWorkout> = {}): PlanWorkout {
	return {
		id: "w1",
		date: "2026-12-15",
		startTime: "17:00",
		durationMinutes: 60,
		focus: "Threshold 4×8",
		description: null,
		edited: false,
		sport: "Ride",
		steps: [],
		target: "intervalsIcu",
		...overrides,
	};
}

function recordsAt(iso: string) {
	return [{ timestamp: iso }];
}

describe("rideWallClock", () => {
	it("converts the first record timestamp into the training timezone", () => {
		expect(
			rideWallClock(recordsAt("2026-12-15T16:30:00.000Z"), "Europe/Zurich"),
		).toBe("2026-12-15T17:30");
		expect(rideWallClock(recordsAt("2026-12-15T16:30:00.000Z"), "UTC")).toBe(
			"2026-12-15T16:30",
		);
	});

	it("handles DST offsets", () => {
		expect(
			rideWallClock(recordsAt("2026-07-15T16:30:00.000Z"), "Europe/Zurich"),
		).toBe("2026-07-15T18:30");
	});

	it("returns null for missing or invalid timestamps", () => {
		expect(rideWallClock([], "UTC")).toBeNull();
		expect(rideWallClock(recordsAt("not-a-date"), "UTC")).toBeNull();
	});
});

describe("computeRideReference", () => {
	const summary = { date: "2026-12-15", totalTimerTime: 3600 };
	const records = recordsAt("2026-12-15T16:30:00.000Z");

	it("uses the stable provider prefix", () => {
		expect(
			computeRideReference({
				source: "strava",
				sourceId: "123",
				records,
				summary,
			}),
		).toBe("strava:123");
		expect(
			computeRideReference({
				source: "wahoo",
				sourceId: "abc",
				records,
				summary,
			}),
		).toBe("wahoo:abc");
		expect(
			computeRideReference({
				source: "intervals-icu",
				sourceId: "i1",
				records,
				summary,
			}),
		).toBe("intervals-icu:i1");
	});

	it("uses start instant and timer time for FIT uploads", () => {
		expect(
			computeRideReference({
				source: "fit-upload",
				sourceId: "ignored",
				records,
				summary,
			}),
		).toBe("fit:2026-12-15T16:30:00.000Z:3600");
	});
});

describe("ride matching", () => {
	it("matches a planned ride by wall-clock date and start time", () => {
		const plan = [workout({ startTime: "17:00" })];
		expect(findPlannedWorkoutForRide(plan, "2026-12-15T17:30")?.focus).toBe(
			"Threshold 4×8",
		);
		expect(findPlannedWorkoutForRide(plan, "2026-12-16T17:30")).toBeNull();
	});

	it("finds unmatched rides by wall clock, not summary.date", () => {
		const plan = [workout()];
		// summary.date could be UTC's previous day; matching uses records wall clock.
		const matched = findUnmatchedPlannedWorkouts({
			workouts: plan,
			date: "2026-12-15",
			activities: [
				{
					records: recordsAt("2026-12-15T16:30:00.000Z"),
				},
			],
			sessions: [],
			timezone: "Europe/Zurich",
			intervalsIcuConnected: false,
		});
		expect(matched).toHaveLength(0);

		const unmatched = findUnmatchedPlannedWorkouts({
			workouts: plan,
			date: "2026-12-15",
			activities: [
				{
					records: recordsAt("2026-12-16T16:30:00.000Z"),
				},
			],
			sessions: [],
			timezone: "Europe/Zurich",
			intervalsIcuConnected: false,
		});
		expect(unmatched.map((w) => w.focus)).toEqual(["Threshold 4×8"]);
	});
});

describe("sport normalization", () => {
	it("maps planned sports to recorded equivalents", () => {
		expect(sportsEquivalent("Run", "TrailRun")).toBe(true);
		expect(sportsEquivalent("WeightTraining", "Crossfit")).toBe(true);
		expect(sportsEquivalent("Yoga", "Yoga")).toBe(true);
		expect(sportsEquivalent("Run", "Swim")).toBe(false);
	});

	it("matches non-rides only when intervals.icu is connected", () => {
		const plan = [workout({ sport: "WeightTraining", focus: "Strength" })];
		expect(
			findUnmatchedPlannedWorkouts({
				workouts: plan,
				date: "2026-12-15",
				activities: [],
				sessions: [],
				timezone: "UTC",
				intervalsIcuConnected: false,
			}),
		).toHaveLength(0);

		expect(
			findUnmatchedPlannedWorkouts({
				workouts: plan,
				date: "2026-12-15",
				activities: [],
				sessions: [{ date: "2026-12-15", sport: "Crossfit" }],
				timezone: "UTC",
				intervalsIcuConnected: true,
			}),
		).toHaveLength(0);

		expect(
			findUnmatchedPlannedWorkouts({
				workouts: plan,
				date: "2026-12-15",
				activities: [],
				sessions: [],
				timezone: "UTC",
				intervalsIcuConnected: true,
			}),
		).toHaveLength(1);
	});
});
