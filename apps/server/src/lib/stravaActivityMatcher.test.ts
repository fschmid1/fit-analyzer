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
		sport_type: "Ride",
		type: "Ride",
		...overrides,
	};
}

const LOCAL = { startTime: START };

describe("matchStravaActivity", () => {
	it("matches the ride that started at the same instant", () => {
		expect(matchStravaActivity(LOCAL, [ride()])?.id).toBe(1);
	});

	it("tolerates a rounding difference of seconds", () => {
		expect(
			matchStravaActivity(LOCAL, [
				ride({ start_date: "2026-12-16T09:00:43.000Z" }),
			])?.id,
		).toBe(1);
	});

	it("does not match a ride that started three minutes later", () => {
		// This is the neighbouring ride the loose window used to steal.
		expect(
			matchStravaActivity(LOCAL, [
				ride({ start_date: "2026-12-16T09:03:00.000Z" }),
			]),
		).toBeNull();
	});

	it("does not match a run that started at the same time", () => {
		expect(
			matchStravaActivity(LOCAL, [ride({ sport_type: "Run", type: "Run" })]),
		).toBeNull();
	});

	it("accepts a ride type reported only in sport_type", () => {
		expect(
			matchStravaActivity(LOCAL, [
				ride({ sport_type: "VirtualRide", type: undefined }),
			])?.id,
		).toBe(1);
	});

	it("accepts a candidate that reports no type at all", () => {
		expect(
			matchStravaActivity(LOCAL, [ride({ sport_type: null, type: null })])?.id,
		).toBe(1);
	});

	it("prefers the closest start when a ride was uploaded twice", () => {
		const match = matchStravaActivity(LOCAL, [
			ride({ id: 1, start_date: "2026-12-16T09:00:50.000Z" }),
			ride({ id: 2, start_date: "2026-12-16T09:00:02.000Z" }),
		]);
		expect(match?.id).toBe(2);
	});

	it("cannot match a ride with no start time", () => {
		expect(matchStravaActivity({ startTime: null }, [ride()])).toBeNull();
	});

	it("ignores a candidate without an id", () => {
		expect(
			matchStravaActivity(LOCAL, [
				ride({ id: undefined as unknown as number }),
			]),
		).toBeNull();
	});
});
