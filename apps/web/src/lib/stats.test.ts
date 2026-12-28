import { describe, expect, it } from "bun:test";
import type { ActivityRecord, LapMarker } from "@fit-analyzer/shared";
import { buildRideIntervals, parseIntervalSeconds } from "./stats";

const records = Array.from(
	{ length: 601 },
	(_, elapsedSeconds) =>
		({
			elapsedSeconds,
			power: elapsedSeconds < 300 ? 100 : 200,
			heartRate: 140,
			cadence: 90,
		}) as ActivityRecord,
);
const laps = [
	{ startSeconds: 0 },
	{ startSeconds: 300 },
	{ startSeconds: 540 },
] as LapMarker[];

describe("buildRideIntervals", () => {
	it("has no intervals for a ride saved without any", () => {
		const intervals = buildRideIntervals({ records, laps }, "", []);
		expect(intervals.laps).toEqual([]);
		expect(intervals.custom).toEqual([]);
	});

	it("cuts one interval per lap after the first, capped at the ride's end", () => {
		const intervals = buildRideIntervals({ records, laps }, "2", []);
		expect(intervals.laps.map((i) => [i.startSeconds, i.endSeconds])).toEqual([
			[300, 420],
			[540, 600],
		]);
		expect(intervals.laps[0].avgPower).toBe(200);
	});

	it("keeps custom ranges in order", () => {
		const { custom } = buildRideIntervals({ records, laps }, "", [
			[300, 400],
			[0, 100],
		]);
		expect(custom.map((i) => [i.index, i.avgPower])).toEqual([
			[0, 200],
			[1, 100],
		]);
	});
});

describe("parseIntervalSeconds", () => {
	it("reads minutes and treats an unusable field as unset", () => {
		expect(["1.5", "", "-2", "abc"].map(parseIntervalSeconds)).toEqual([
			90, 0, 0, 0,
		]);
	});
});
