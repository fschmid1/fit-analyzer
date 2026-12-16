import type { StravaActivityCandidate } from "@fit-analyzer/shared";
import { describe, expect, it } from "bun:test";
import { matchStravaActivity } from "./stravaActivityMatcher.js";

const START = "2026-12-16T09:00:00.000Z";

function ride(
	overrides: Partial<StravaActivityCandidate> = {},
): StravaActivityCandidate {
	return {
		id: 1,
		start_date: START,
		moving_time: 4500,
		elapsed_time: 4500,
		distance: 27_700,
		sport_type: "Ride",
		...overrides,
	};
}

const LOCAL = { startTime: START, durationSeconds: 4500, distanceKm: 27.7 };

describe("matchStravaActivity", () => {
	it("matches the ride that started at the same time", () => {
		const match = matchStravaActivity(LOCAL, [ride()]);
		expect(match?.id).toBe(1);
	});

	it("tolerates a start skew of a few minutes", () => {
		const match = matchStravaActivity(LOCAL, [
			ride({ start_date: "2026-12-16T09:03:00.000Z" }),
		]);
		expect(match?.id).toBe(1);
	});

	it("ignores an activity that started much later", () => {
		const match = matchStravaActivity(LOCAL, [
			ride({ start_date: "2026-12-16T11:00:00.000Z" }),
		]);
		expect(match).toBeNull();
	});

	it("ignores an activity with a different duration", () => {
		const match = matchStravaActivity(LOCAL, [
			ride({ moving_time: 3000, elapsed_time: 3000 }),
		]);
		expect(match).toBeNull();
	});

	it("ignores an activity on a different route", () => {
		const match = matchStravaActivity(LOCAL, [ride({ distance: 60_000 })]);
		expect(match).toBeNull();
	});

	it("accepts elapsed time when moving time differs", () => {
		const match = matchStravaActivity(LOCAL, [
			ride({ moving_time: 4200, elapsed_time: 4500 }),
		]);
		expect(match?.id).toBe(1);
	});

	it("still matches when the local ride recorded no distance", () => {
		const match = matchStravaActivity({ ...LOCAL, distanceKm: 0 }, [
			ride({ distance: 60_000 }),
		]);
		expect(match?.id).toBe(1);
	});

	it("prefers the closest start when two rides are close", () => {
		const match = matchStravaActivity(LOCAL, [
			ride({ id: 1, start_date: "2026-12-16T09:04:00.000Z" }),
			ride({ id: 2, start_date: "2026-12-16T09:00:30.000Z" }),
		]);
		expect(match?.id).toBe(2);
	});

	it("cannot match a ride with no start time", () => {
		expect(
			matchStravaActivity({ ...LOCAL, startTime: null }, [ride()]),
		).toBeNull();
	});

	it("ignores a candidate without an id", () => {
		const match = matchStravaActivity(LOCAL, [
			ride({ id: undefined as unknown as number }),
		]);
		expect(match).toBeNull();
	});
});
