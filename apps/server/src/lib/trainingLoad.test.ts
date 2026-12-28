import "./testAppDb.js";
import { beforeEach, describe, expect, it } from "bun:test";
import type { ToolResult } from "@fit-analyzer/shared";

const { db } = await import("../db.js");
const { updateAthleteProfile } = await import("./athleteProfile.js");
const { crossTrainingSessionRepo } = await import(
	"./crossTrainingSessionRepo.js"
);
const { computeTrainingLoad } = await import("./trainingLoad.js");
const { trainingLoadHandler } = await import("./tools/trainingLoad.js");
const { rideRecommendationHandler } = await import(
	"./tools/rideRecommendation.js"
);
const { workoutGeneratorHandler } = await import("./tools/workoutGenerator.js");

const USER = "user-a";
const NOW = new Date("2026-06-30T12:00:00Z");

const dayBefore = (now: Date, days: number) =>
	new Date(now.getTime() - days * 86_400_000).toISOString().slice(0, 10);

/** One hour at the given normalized power; at FTP that is 100 TSS. */
function insertRide(date: string, summary: object, records: unknown[] = []) {
	db.run(
		"INSERT INTO activities (id, date, summary, records, laps, user_id) VALUES (?, ?, ?, ?, '[]', ?)",
		[
			crypto.randomUUID(),
			date,
			JSON.stringify({ date, totalTimerTime: 3600, ...summary }),
			JSON.stringify(records),
			USER,
		],
	);
}

function insertDailyRides(now: Date, days: number) {
	for (let i = 0; i < days; i++) {
		insertRide(dayBefore(now, i), { normalizedPower: 200 });
	}
}

beforeEach(() => {
	db.run("DELETE FROM activities");
	db.run("DELETE FROM cross_training_sessions");
	db.run("DELETE FROM user_settings");
	updateAthleteProfile(USER, { ftp: 200 });
});

describe("computeTrainingLoad", () => {
	it("counts training from before the window towards fitness", () => {
		insertDailyRides(NOW, 300);
		const load = computeTrainingLoad(USER, 7, NOW);

		// 100 TSS a day for months: CTL, ATL and the daily load converge.
		expect(load.current.ctl).toBeGreaterThan(98);
		expect(load.current.atl).toBeCloseTo(100, 0);
		expect(load.days[0].ctl).toBeGreaterThan(98);
		expect(load.totalTss).toBe(700);
	});

	it("ends the window today", () => {
		insertDailyRides(NOW, 300);
		const { days } = computeTrainingLoad(USER, 7, NOW);

		expect(days.map((d) => d.date)).toEqual([
			"2026-06-24",
			"2026-06-25",
			"2026-06-26",
			"2026-06-27",
			"2026-06-28",
			"2026-06-29",
			"2026-06-30",
		]);
		expect(days.at(-1)?.tss).toBe(100);
	});

	it("measures against the profile FTP and includes cross-training load", () => {
		updateAthleteProfile(USER, { ftp: 400 });
		insertRide("2026-06-30", { normalizedPower: 200 });
		crossTrainingSessionRepo.upsert({
			userId: USER,
			date: "2026-06-30",
			startTime: null,
			sport: "WeightTraining",
			name: "Gym",
			durationSeconds: 3600,
			elapsedSeconds: null,
			distanceKm: null,
			avgHeartRate: null,
			maxHeartRate: null,
			trainingLoad: 30,
			kgLifted: null,
			description: null,
			tags: [],
			source: "intervals-icu",
			sourceActivityId: "gym-1",
		});

		const load = computeTrainingLoad(USER, 1, NOW);
		expect(load.ftp).toEqual({ watts: 400, source: "profile" });
		expect(load.totalTss).toBe(25 + 30);
		expect(load.crossTrainingLoad).toBe(30);
	});

	it("derives normalized power from the records when the summary has none", () => {
		const records = Array.from({ length: 600 }, (_, s) => ({
			timestamp: new Date(NOW.getTime() + s * 1000).toISOString(),
			elapsedSeconds: s,
			power: 200,
			speed: null,
		}));
		insertRide("2026-06-30", { avgPower: 200 }, records);
		expect(computeTrainingLoad(USER, 1, NOW).totalTss).toBe(100);
	});
});

describe("tools built on training load", () => {
	const context = { userId: USER };
	const phaseOf = (result: ToolResult) =>
		(result.display as { phase: string | null }).phase;

	it("report the same fitness, fatigue and form", async () => {
		insertDailyRides(new Date(), 60);
		const load = await trainingLoadHandler({}, context);
		const ride = await rideRecommendationHandler({}, context);

		const { current } = load.display as { current: object };
		expect((ride.display as { trainingLoad: object }).trainingLoad).toEqual(
			current,
		);
	});

	it("do not treat a past event as race week", async () => {
		const args = { focus: "endurance", eventDate: dayBefore(new Date(), 30) };
		expect(phaseOf(await rideRecommendationHandler(args, context))).toBe(
			"Race complete",
		);
		expect(phaseOf(await workoutGeneratorHandler(args, context))).toBe(
			"Race complete",
		);
	});

	it("generate workouts from the profile FTP", async () => {
		const result = await workoutGeneratorHandler(
			{ focus: "threshold" },
			context,
		);
		expect((result.display as { ftp: number }).ftp).toBe(200);
	});
});
