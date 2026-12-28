import "./testAppDb.js";
import { beforeEach, describe, expect, it } from "bun:test";
import {
	buildPowerBySecond,
	mapStoredRecords,
	peakPowerFromSeconds,
	type StoredRecord,
} from "@fit-analyzer/shared";

const { db } = await import("../db.js");
const { activities } = await import("../routes/activities.js");
const { computeActivityStats, computeAllTimeEstimates } = await import(
	"./athleteStats.js"
);
const { powerCurveHandler } = await import("./tools/powerCurve.js");
const { trendAnalysisHandler } = await import("./tools/trendAnalysis.js");

const USER = "user-a";

/** A 25-minute ride with varying power, gaps between samples and coasting. */
function makeRecords(base: number): StoredRecord[] {
	const records: StoredRecord[] = [];
	for (let s = 0; s < 1500; s += s % 7 === 0 ? 3 : 1) {
		records.push({
			timestamp: new Date(Date.UTC(2026, 0, 1, 8, 0, s)).toISOString(),
			elapsedSeconds: s,
			power: s % 50 < 5 ? 0 : Math.round(base + 80 * Math.sin(s / 40)),
			heartRate: 140,
			cadence: 85,
			speed: 30,
			gradient: 0,
			lat: null,
			lng: null,
		});
	}
	return records;
}

const today = new Date().toISOString().slice(0, 10);
const ridden = [makeRecords(200), makeRecords(260)];
const expectedPeak = (ride: number, seconds: number) =>
	peakPowerFromSeconds(
		buildPowerBySecond(mapStoredRecords(ridden[ride])),
		seconds,
	);

function insertRide(id: string, records: string, summary: object = {}) {
	db.run(
		"INSERT INTO activities (id, date, summary, records, laps, user_id) VALUES (?, ?, ?, ?, '[]', ?)",
		[
			id,
			today,
			JSON.stringify({
				date: today,
				totalTimerTime: 1500,
				peak20minPower: 9999,
				maxHeartRate: 180,
				...summary,
			}),
			records,
			USER,
		],
	);
}

async function listRides() {
	const response = await activities.request("/", {
		headers: { "x-authentik-username": USER },
	});
	const body = (await response.json()) as {
		activities: { id: string; summary: Record<string, unknown> }[];
	};
	return new Map(body.activities.map((a) => [a.id, a.summary]));
}

/** Every reader's output over the two rides. */
async function readEverything() {
	const context = { userId: USER };
	return {
		list: Object.fromEntries(await listRides()),
		stats: computeActivityStats(USER, today, today),
		estimates: computeAllTimeEstimates(USER, null),
		curve: (await powerCurveHandler({ activityId: "ride-0" }, context)).display,
		trend: (await trendAnalysisHandler({ metric: "peak5minPower" }, context))
			.display,
	};
}

beforeEach(() => {
	db.run("DELETE FROM activities");
	insertRide("ride-0", JSON.stringify(ridden[0]));
	insertRide("ride-1", JSON.stringify(ridden[1]), { totalDistanceKm: 12.3 });
});

describe("ride metrics", () => {
	it("give the same numbers as computing from the records", async () => {
		const { list, stats, estimates, curve, trend } = await readEverything();

		for (const ride of [0, 1]) {
			expect(list[`ride-${ride}`]).toMatchObject({
				peak1minPower: expectedPeak(ride, 60),
				peak5minPower: expectedPeak(ride, 300),
				peak20minPower: expectedPeak(ride, 1200),
			});
		}
		// 30 km/h for just under 25 minutes, missing from the legacy summary.
		expect(list["ride-0"].totalDistanceKm).toBe(12.5);
		expect(list["ride-1"].totalDistanceKm).toBe(12.3);

		const best20 = expectedPeak(1, 1200) as number;
		expect(stats).toMatchObject({
			peak1minPower: expectedPeak(1, 60),
			peak20minPower: best20,
			totalDistanceKm: 24.8,
		});
		expect(estimates.estimatedFtp).toBe(Math.round(best20 * 0.95));
		expect(curve).toMatchObject({
			durations: [5, 30, 60, 300, 600, 1200, 3600].map((seconds) => ({
				seconds,
				current: expectedPeak(0, seconds),
				allTimeBest: expectedPeak(1, seconds),
			})),
		});
		expect((trend as { values: number[] }).values.sort()).toEqual(
			[expectedPeak(0, 300), expectedPeak(1, 300)].sort() as number[],
		);
	});

	it("are stored, so later reads never touch the records", async () => {
		const first = await readEverything();
		db.run("UPDATE activities SET records = 'not json'");
		expect(await readEverything()).toEqual(first);
	});

	it("are recomputed when stored by an older version", async () => {
		const first = await readEverything();
		db.run(
			`UPDATE activities SET ride_metrics = '{"version":0,"peakPowers":null}'`,
		);
		expect(await readEverything()).toEqual(first);
	});

	it("tolerate rides without readable records", async () => {
		insertRide("empty", "[]");
		insertRide("broken", "{");
		const list = await listRides();
		expect(list.get("empty")).toMatchObject({
			peak20minPower: 9999,
			totalDistanceKm: null,
		});
		expect(list.has("broken")).toBe(true);
	});
});
