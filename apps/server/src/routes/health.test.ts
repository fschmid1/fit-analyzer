import "../lib/testAppDb.js";
import {
	afterAll,
	beforeEach,
	describe,
	expect,
	it,
	setSystemTime,
} from "bun:test";
import type {
	CrossTrainingSession,
	HealthSyncDay,
	HealthSyncWorkout,
	StatsResponse,
} from "@fit-analyzer/shared";

const { db } = await import("../db.js");
const { api } = await import("../api.js");
const { coachTriggerRepo } = await import("../lib/coachTriggerRepo.js");
const { coachTriggerQueue } = await import("../lib/coachTriggerQueue.js");
const { crossTrainingSessionRepo } = await import(
	"../lib/crossTrainingSessionRepo.js"
);
const { resolveActiveHealthContext } = await import(
	"../lib/athleteHealthContext.js"
);
const { runProactiveTick } = await import("../lib/proactiveScheduler.js");
const { proactiveSettingsRepo } = await import("../lib/proactiveSettings.js");
const { areSessionsKnown, hasSessionSource } = await import(
	"../lib/sessionCoverage.js"
);

const NOW = "2026-12-16T08:00:00.000Z";
const RUN_ID = "7B1F3C0E-6F0A-4B0E-9D1C-2A5D8C1E4F60";

coachTriggerQueue.pump = async () => {};
afterAll(() => {
	setSystemTime();
});

beforeEach(() => {
	setSystemTime(new Date(NOW));
	for (const table of [
		"user_settings",
		"health_daily_history",
		"cross_training_sessions",
		"coach_triggers",
		"intervals_icu_connections",
	]) {
		db.run(`DELETE FROM ${table}`);
	}
});

function request(method: string, path: string, body?: unknown, user = "alex") {
	return Promise.resolve(
		api.request(path, {
			method,
			headers: { "x-authentik-username": user },
			body: typeof body === "string" ? body : JSON.stringify(body),
		}),
	);
}

type Upload = {
	days?: (Partial<HealthSyncDay> & { date: string })[];
	workouts?: Partial<HealthSyncWorkout>[];
	deletedWorkoutIds?: string[];
};

const upload = (body: Upload, user?: string) =>
	request(
		"POST",
		"/health/sync",
		{ days: [], workouts: [], deletedWorkoutIds: [], ...body },
		user,
	);

async function accepted(body: Upload, user?: string) {
	const response = await upload(body, user);
	expect(response.status).toBe(200);
	return response.json();
}

async function stats(): Promise<StatsResponse> {
	const response = await request(
		"GET",
		"/health?startDate=2026-12-01&endDate=2026-12-31",
	);
	return (await response.json()) as StatsResponse;
}

async function sessions(): Promise<CrossTrainingSession[]> {
	const response = await request("GET", "/sessions");
	return ((await response.json()) as { sessions: CrossTrainingSession[] })
		.sessions;
}

const night = (durationMinutes: number, inBedMinutes: number | null = 480) => ({
	durationMinutes,
	inBedMinutes,
	stages: null,
	start: "2026-12-15T22:00:00+01:00",
	end: "2026-12-16T06:00:00+01:00",
});

const run: HealthSyncWorkout = {
	id: RUN_ID,
	sport: "Run",
	date: "2026-12-15",
	startTime: "18:15",
	durationSeconds: 1800.4,
	elapsedSeconds: 1900,
	distanceKm: 5.25,
	avgHeartRate: 150.6,
	maxHeartRate: 172,
};

function importFromIntervals(
	overrides: Partial<
		Parameters<typeof crossTrainingSessionRepo.upsert>[0]
	> = {},
) {
	crossTrainingSessionRepo.upsert({
		userId: "alex",
		date: "2026-12-15",
		startTime: "18:16",
		sport: "Run",
		name: "Evening run",
		durationSeconds: 1790,
		elapsedSeconds: 1890,
		distanceKm: 5.2,
		avgHeartRate: 150,
		maxHeartRate: 172,
		trainingLoad: 40,
		kgLifted: null,
		description: null,
		tags: [],
		source: "intervals-icu",
		sourceActivityId: "i1",
		...overrides,
	});
}

describe("uploading days from Apple Health", () => {
	it("reports the last upload and the newest day with recovery data", async () => {
		expect(await (await request("GET", "/health/sync")).json()).toEqual({
			lastSyncAt: null,
			newestDate: null,
		});
		const status = await accepted({
			days: [
				{ date: "2026-12-14", restingHeartRate: 50 },
				{ date: "2026-12-16", weightKg: 70 },
			],
		});
		expect(status).toEqual({ lastSyncAt: NOW, newestDate: "2026-12-14" });
		expect(await (await request("GET", "/health/sync")).json()).toEqual(status);
		// Another athlete sees none of it.
		expect(
			await (await request("GET", "/health/sync", undefined, "kim")).json(),
		).toEqual({ lastSyncAt: null, newestDate: null });
	});

	it("replaces what it has a value for, the night as a whole, and keeps the rest", async () => {
		await accepted({
			days: [
				{
					date: "2026-12-16",
					hrvMs: 60,
					sleepHeartRate: 50,
					sleep: {
						...night(300),
						stages: {
							awakeMinutes: 10,
							lightMinutes: 200,
							deepMinutes: 50,
							remMinutes: 50,
						},
					},
				},
			],
		});
		await accepted({
			days: [{ date: "2026-12-16", sleepHeartRate: 48.4, sleep: night(420) }],
		});
		const { history, health } = await stats();
		expect(history).toEqual([
			{
				date: "2026-12-16",
				rhr: 48,
				hrv: 60,
				respiratoryRate: null,
				spo2: null,
				temperature: null,
				morningHeartRate: null,
				sleepDurationMinutes: 420,
				sleepEfficiencyPercent: 88,
				deepMinutes: null,
				remMinutes: null,
			},
		]);
		expect(health?.sleep?.recentNights[0]).toMatchObject({
			durationFormatted: "7h 00m",
			quality: "88% efficiency",
		});
	});

	it("shows Apple's resting heart rate, else the one asleep", async () => {
		await accepted({
			days: [
				{ date: "2026-12-15", sleepHeartRate: 50 },
				{
					date: "2026-12-16",
					restingHeartRate: 54,
					sleepHeartRate: 60,
					morningHeartRate: 47,
				},
			],
		});
		const { history, health } = await stats();
		expect(history.map((day) => day.rhr)).toEqual([50, 54]);
		expect(health?.rhr).toEqual({
			current: 54,
			trend7d: 52,
			status: "normal",
		});
		expect(health?.morningHeartRate?.current).toBe(47);
	});

	it("averages over the seven days ending at the newest one", async () => {
		await accepted({
			days: [
				{ date: "2026-12-09", hrvMs: 500, weightKg: 90 },
				{ date: "2026-12-10", hrvMs: 60, weightKg: 71 },
				{ date: "2026-12-16", hrvMs: 80 },
			],
		});
		const { health } = await stats();
		expect(health?.hrv).toEqual({
			current: 80,
			trend7d: 70,
			status: "normal",
		});
		expect(health?.bodyComposition).toEqual({
			weightKg: 71,
			asOf: "2026-12-10",
		});
		const coach = resolveActiveHealthContext("alex");
		expect(coach.newestRelevantDate).toBe("2026-12-16");
		expect(coach.formatted).toContain("Apple Health");
		expect(coach.formatted).toContain("- Weight: 71 kg (2026-12-10)");
	});

	it("keeps the last known weight, however old", async () => {
		await accepted({
			days: [
				{ date: "2026-06-01", weightKg: 74 },
				{ date: "2026-11-30", weightKg: 71 },
			],
		});
		// Nothing recent: no health at all, which the stats pages rely on.
		expect((await stats()).health).toBeNull();

		await accepted({ days: [{ date: "2026-12-16", hrvMs: 80 }] });
		await accepted({ days: [{ date: "2026-12-16", weightKg: 60 }] }, "kim");
		const { health } = await stats();
		expect(health?.bodyComposition).toEqual({
			weightKg: 71,
			asOf: "2026-11-30",
		});
		expect(health?.hrv?.trend7d).toBe(80);
		expect(resolveActiveHealthContext("alex").formatted).toContain(
			"- Weight: 71 kg (2026-11-30)",
		);
	});

	it("does not take time in bed without sleep for a night", async () => {
		const status = await accepted({
			days: [{ date: "2026-12-16", sleep: night(0) }],
		});
		expect(status).toEqual({ lastSyncAt: NOW, newestDate: null });
	});
});

describe("values deleted from Apple Health", () => {
	const stored = () =>
		db
			.query<{ user_id: string; source: string; data: string }, []>(
				"SELECT user_id, source, data FROM health_daily_history ORDER BY user_id, source",
			)
			.all()
			.map(({ data, ...row }) => ({ ...row, ...JSON.parse(data) }));

	it("go, unless the same day has a new one", async () => {
		await accepted({
			days: [
				{ date: "2026-12-16", hrvMs: 60, weightKg: 70, sleep: night(420) },
			],
		});
		const body: Upload = {
			days: [
				{ date: "2026-12-16", hrvMs: 65, cleared: ["hrvMs", "sleep", "spo2"] },
			],
		};
		await accepted(body);
		const once = stored();
		expect(once).toEqual([
			expect.objectContaining({ hrvMs: 65, weightKg: 70, sleep: null }),
		]);
		expect(once[0]).not.toHaveProperty("cleared");
		await accepted(body);
		expect(stored()).toEqual(once);
	});

	it("take the day with them when nothing is left, but only this one", async () => {
		const day = { date: "2026-12-16", hrvMs: 60 };
		await accepted({ days: [day] });
		await accepted({ days: [day] }, "kim");
		db.run(
			"INSERT INTO health_daily_history (user_id, source, date, data) VALUES ('alex', 'openwearables', '2026-12-16', '{}')",
		);
		const body: Upload = { days: [{ date: "2026-12-16", cleared: ["hrvMs"] }] };
		for (let i = 0; i < 2; i++) {
			expect(await accepted(body)).toEqual({
				lastSyncAt: NOW,
				newestDate: null,
			});
			expect(stored()).toEqual([
				{ user_id: "alex", source: "openwearables" },
				expect.objectContaining({ user_id: "kim", hrvMs: 60 }),
			]);
		}
	});
});

describe("a bad upload", () => {
	const day = (values: Record<string, unknown>) => ({
		days: [
			{ date: "2026-12-15", hrvMs: 60 },
			{ date: "2026-12-16", ...values },
		],
	});
	const workout = (values: Record<string, unknown>) => ({
		workouts: [{ ...run, ...values }],
	});
	const bodies: Record<string, unknown> = {
		"no JSON": "{",
		"no lists": "{}",
		"an impossible date": day({ date: "2026-02-30" }),
		"a day in the future": day({ date: "2026-12-18" }),
		"a fraction for SpO2": day({ spo2: 0.97 }),
		"a heart rate of zero": day({ restingHeartRate: 0 }),
		Fahrenheit: day({ temperatureC: 97 }),
		"text for a number": day({ hrvMs: "60" }),
		"a night that ends before it starts": day({
			sleep: { ...night(420), end: "2026-12-15T06:00:00Z" },
		}),
		"an unknown value to clear": day({ cleared: ["date"] }),
		"a ride": workout({ sport: "VirtualRide" }),
		"no UUID": workout({ id: "1" }),
		"no time": workout({ startTime: "24:00" }),
		"too many days": {
			days: Array.from({ length: 101 }, () => ({ date: "2026-12-16" })),
		},
		"too many workouts": { workouts: Array.from({ length: 501 }, () => run) },
	};
	for (const [name, body] of Object.entries(bodies)) {
		it(`is turned away as a whole: ${name}`, async () => {
			const response =
				typeof body === "string"
					? await request("POST", "/health/sync", body)
					: await upload(body as Upload);
			expect(response.status).toBe(400);
			expect(((await response.json()) as { error: string }).error).not.toBe("");
			expect(db.query("SELECT 1 FROM health_daily_history").all()).toEqual([]);
			expect(db.query("SELECT 1 FROM cross_training_sessions").all()).toEqual(
				[],
			);
		});
	}

	it("accepts the phone's tomorrow, whose timezone may be ahead", async () => {
		await accepted({ days: [{ date: "2026-12-17", hrvMs: 60 }] });
	});
});

describe("the readiness check after an upload", () => {
	const trigger = () =>
		coachTriggerRepo.getByDedupeKey("alex", "readiness:2026-12-16");

	beforeEach(() => {
		proactiveSettingsRepo.update("alex", { enabled: true }, new Date(NOW));
	});

	it("needs a night, resting heart rate or HRV of today", async () => {
		await accepted({
			days: [
				{ date: "2026-12-15", hrvMs: 60 },
				{ date: "2026-12-16", weightKg: 70, morningHeartRate: 50 },
			],
		});
		expect(trigger()).toBeNull();
		await accepted({ days: [{ date: "2026-12-16", sleep: night(420) }] });
		expect(trigger()?.status).toBe("pending");
	});

	it("goes by the athlete's timezone", async () => {
		db.run(
			"UPDATE user_settings SET training_timezone = 'Pacific/Auckland' WHERE user_id = 'alex'",
		);
		setSystemTime(new Date("2026-12-15T18:00:00Z"));
		await accepted({ days: [{ date: "2026-12-16", hrvMs: 60 }] });
		expect(trigger()?.status).toBe("pending");
	});

	it.each([
		["06:59", undefined],
		["07:00", "pending"],
		["07:01", "pending"],
	])("waits for 07:00 local time: %s", async (time, status) => {
		db.run(
			"UPDATE user_settings SET training_timezone = 'Europe/Berlin' WHERE user_id = 'alex'",
		);
		setSystemTime(new Date(`2026-12-16T${time}:00+01:00`));
		await accepted({ days: [{ date: "2026-12-16", hrvMs: 60 }] });
		expect(trigger()?.status).toBe(status as "pending" | undefined);
	});

	it("leaves an early upload to the scheduler", async () => {
		db.run(
			"UPDATE user_settings SET training_timezone = 'Europe/Berlin' WHERE user_id = 'alex'",
		);
		db.run(
			"INSERT INTO intervals_icu_connections (user_id, api_key, key_valid) VALUES ('alex', 'k', 1)",
		);
		setSystemTime(new Date("2026-12-16T00:30:00+01:00"));
		await accepted({ days: [{ date: "2026-12-16", hrvMs: 60 }] });
		await runProactiveTick(new Date("2026-12-16T06:59:00+01:00"));
		expect(trigger()).toBeNull();
		await runProactiveTick(new Date("2026-12-16T07:00:00+01:00"));
		expect(trigger()?.status).toBe("pending");
	});
});

describe("uploading workouts from Apple Health", () => {
	it("stores a workout once and removes it when it is deleted", async () => {
		await accepted({ workouts: [run] });
		await accepted({ workouts: [{ ...run, id: RUN_ID.toLowerCase() }] });
		expect(await sessions()).toEqual([
			expect.objectContaining({
				sport: "Run",
				name: "Run",
				startTime: "18:15",
				durationSeconds: 1800,
				distanceKm: 5.3,
				avgHeartRate: 151,
				trainingLoad: null,
				source: "apple-health",
			}),
		]);
		// Only the athlete's own.
		await accepted({ deletedWorkoutIds: [RUN_ID] }, "kim");
		expect(await sessions()).toHaveLength(1);
		await accepted({ deletedWorkoutIds: [RUN_ID] });
		expect(await sessions()).toEqual([]);
	});

	const shownSources = async () => (await sessions()).map((s) => s.source);

	it("shows a workout that intervals.icu has too once, whichever came first", async () => {
		importFromIntervals();
		await accepted({ workouts: [run] });
		expect(await shownSources()).toEqual(["intervals-icu"]);

		db.run("DELETE FROM cross_training_sessions");
		await accepted({ workouts: [run] });
		expect(await shownSources()).toEqual(["apple-health"]);
		importFromIntervals();
		expect(await shownSources()).toEqual(["intervals-icu"]);
		const { recent, listInRange, loadByDate } = crossTrainingSessionRepo;
		expect(recent("alex", "2026-12-01")).toHaveLength(1);
		expect(listInRange("alex", "2026-12-15", "2026-12-15")).toHaveLength(1);
		expect(loadByDate("alex", "2026-12-15", "2026-12-15")).toEqual([
			{ date: "2026-12-15", trainingLoad: 40 },
		]);

		// Deleting it on the phone leaves the one at intervals.icu.
		await accepted({ deletedWorkoutIds: [RUN_ID] });
		expect(await shownSources()).toEqual(["intervals-icu"]);
	});

	it("goes by time, not by what the service calls the sport", async () => {
		importFromIntervals({ sport: "Workout" });
		await accepted({ workouts: [run] });
		expect(await shownSources()).toEqual(["intervals-icu"]);
	});

	it.each([
		["another day", { date: "2026-12-14" }],
		["another time of day", { startTime: "18:21" }],
		["an unknown time", { startTime: null }],
		[
			"a warm-up just before",
			{ startTime: "18:12", durationSeconds: 180, elapsedSeconds: 180 },
		],
	])("keeps two workouts apart: %s", async (_name, overrides) => {
		importFromIntervals(overrides);
		await accepted({ workouts: [run] });
		expect(await sessions()).toHaveLength(2);
	});
});

describe("whether missing sessions mean missed training", () => {
	const known = () => areSessionsKnown("alex", "2026-12-15", "Europe/Berlin");

	it("takes an app that has sent workouts, and an upload after the day's end", async () => {
		await accepted({ days: [{ date: "2026-12-16", hrvMs: 60 }] });
		// Reading workouts may not be allowed, which Apple Health does not say.
		expect(hasSessionSource("alex")).toBe(false);
		expect(known()).toBe(false);

		setSystemTime(new Date("2026-12-15T22:59:00Z"));
		await accepted({ workouts: [run] });
		expect(hasSessionSource("alex")).toBe(true);
		expect(known()).toBe(false);

		setSystemTime(new Date("2026-12-15T23:00:00Z"));
		await accepted({});
		expect(known()).toBe(true);
	});

	it("takes intervals.icu alone", () => {
		db.run(
			"INSERT INTO intervals_icu_connections (user_id, api_key, key_valid) VALUES ('alex', 'k', 1)",
		);
		expect(hasSessionSource("alex")).toBe(true);
		expect(known()).toBe(true);
	});
});
