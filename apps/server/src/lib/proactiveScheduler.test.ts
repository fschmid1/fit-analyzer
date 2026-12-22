import { describe, expect, it } from "bun:test";
import type { ActivitySummary, PlanWorkout } from "@fit-analyzer/shared";
import { createTestDb } from "./testDb.js";
import { createCoachCheckinRepo } from "./coachCheckinRepo.js";
import { createCoachTriggerRepo } from "./coachTriggerRepo.js";
import { createProactiveSettingsRepo } from "./proactiveSettings.js";
import {
	createProactiveScheduler,
	type ProactiveSchedulerDeps,
} from "./proactiveScheduler.js";
import type { ProactivePlanRead } from "./proactivePlanContext.js";
import type { ProactiveSessionSummary } from "./proactiveActivityQueries.js";

function workout(overrides: Partial<PlanWorkout> = {}): PlanWorkout {
	return {
		id: "w1",
		date: "2026-12-15",
		startTime: "10:00",
		durationMinutes: 60,
		focus: "Endurance",
		description: null,
		edited: false,
		sport: "Ride",
		steps: [],
		target: "intervalsIcu",
		...overrides,
	};
}

function plan(workouts: PlanWorkout[]): ProactivePlanRead {
	return {
		ok: true,
		plan: {
			connected: true,
			timezone: "UTC",
			today: "2026-12-16",
			primary: "intervalsIcu",
			targets: [],
			workouts,
		},
	};
}

interface HarnessOptions {
	now?: Date;
	plan?: ProactivePlanRead;
	hasHealth?: (userId: string, date: string) => boolean;
	intervalsConnected?: boolean;
	sessions?: ProactiveSessionSummary[];
	activities?: Array<{
		id: string;
		summary: ActivitySummary;
		records: Array<{ timestamp: string }>;
	}>;
}

function harness(options: HarnessOptions = {}) {
	const db = createTestDb();
	const triggerRepo = createCoachTriggerRepo(db);
	const checkinRepo = createCoachCheckinRepo(db);
	const settingsRepo = createProactiveSettingsRepo(db);
	let now = options.now ?? new Date("2026-12-16T09:30:00.000Z");
	const healthCalls: string[] = [];
	const fetchCalls: string[] = [];
	const planCalls: string[] = [];
	let pumpCalls = 0;
	let flushCalls = 0;

	const deps: ProactiveSchedulerDeps = {
		settingsRepo,
		triggerRepo,
		checkinRepo,
		readPlan: async (_userId, oldest, newest) => {
			planCalls.push(`${oldest}..${newest}`);
			return options.plan ?? plan([]);
		},
		hasHealth: (userId, date) => {
			healthCalls.push(date);
			return options.hasHealth?.(userId, date) ?? false;
		},
		fetchOpenWearablesHealth: async (userId) => {
			fetchCalls.push(userId);
		},
		shouldFetchOpenWearables: () => true,
		loadActivitiesInWindow: () => options.activities ?? [],
		loadSessionsInWindow: () => options.sessions ?? [],
		isIntervalsIcuConnected: () => options.intervalsConnected ?? false,
		pumpQueue: async () => {
			pumpCalls++;
		},
		flushPushes: async () => {
			flushCalls++;
		},
		now: () => now,
	};
	const scheduler = createProactiveScheduler(deps);

	const enableUser = (userId: string, at = now) => {
		settingsRepo.update(userId, { enabled: true }, at);
		db.prepare(
			"UPDATE user_settings SET training_timezone = 'UTC' WHERE user_id = ?",
		).run(userId);
		db.prepare(
			"INSERT INTO intervals_icu_connections (user_id, api_key, key_valid) VALUES (?, 'key', 1) ON CONFLICT(user_id) DO UPDATE SET api_key='key', key_valid=1",
		).run(userId);
	};

	return {
		db,
		triggerRepo,
		checkinRepo,
		settingsRepo,
		scheduler,
		enableUser,
		healthCalls,
		fetchCalls,
		planCalls,
		get pumpCalls() {
			return pumpCalls;
		},
		get flushCalls() {
			return flushCalls;
		},
		setNow: (next: Date) => {
			now = next;
		},
	};
}

describe("proactiveScheduler", () => {
	it("does not enqueue readiness without fresh health, then fires once when health arrives", async () => {
		const h = harness({
			now: new Date("2026-12-16T07:05:00.000Z"),
		});
		h.enableUser("u1");
		await h.scheduler.runTick(new Date("2026-12-16T07:05:00.000Z"));
		expect(
			h.triggerRepo.getByDedupeKey("u1", "readiness:2026-12-16"),
		).toBeNull();
		expect(h.fetchCalls).toEqual(["u1"]);

		// HAE ingest at 08:00 makes fresh health available.
		const h2 = harness({
			hasHealth: (_userId, date) => date === "2026-12-16",
		});
		h2.enableUser("u1");
		await h2.scheduler.runTick(new Date("2026-12-16T08:00:00.000Z"));
		const trigger = h2.triggerRepo.getByDedupeKey("u1", "readiness:2026-12-16");
		expect(trigger?.status).toBe("pending");
		expect(trigger?.kind).toBe("readiness");

		// A second tick the same day does not duplicate or re-check health.
		h2.healthCalls.length = 0;
		h2.fetchCalls.length = 0;
		await h2.scheduler.runTick(new Date("2026-12-16T08:15:00.000Z"));
		expect(h2.triggerRepo.listDue("2026-12-16T08:15:00.000Z")).toHaveLength(1);
		expect(h2.healthCalls).toHaveLength(0);
		expect(h2.fetchCalls).toHaveLength(0);
	});

	it("skips health resolution after a completed readiness check-in", async () => {
		const h = harness({
			hasHealth: () => true,
		});
		h.enableUser("u1");
		await h.scheduler.runTick(new Date("2026-12-16T08:00:00.000Z"));
		const trigger = h.triggerRepo.getByDedupeKey("u1", "readiness:2026-12-16");
		if (!trigger) throw new Error("expected readiness trigger");
		h.triggerRepo.markDone(trigger.id, "checkin-1");
		h.healthCalls.length = 0;
		h.fetchCalls.length = 0;
		await h.scheduler.runTick(new Date("2026-12-16T10:00:00.000Z"));
		expect(h.healthCalls).toHaveLength(0);
		expect(h.fetchCalls).toHaveLength(0);
	});

	it("creates missed candidates at 09:00 with a 12:00 grace time and advances the watermark", async () => {
		const h = harness({
			plan: plan([workout({ date: "2026-12-15" })]),
		});
		h.enableUser("u1", new Date("2026-12-14T10:00:00.000Z"));
		await h.scheduler.runTick(new Date("2026-12-16T09:30:00.000Z"));
		const trigger = h.triggerRepo.getByDedupeKey(
			"u1",
			"missed_workout:2026-12-15T10:00|endurance",
		);
		expect(trigger?.status).toBe("pending");
		expect(trigger?.nextAttemptAt).toBe("2026-12-16T12:00:00.000Z");
		expect(trigger?.payload).toEqual({
			date: "2026-12-15",
			workoutKey: "2026-12-15T10:00|endurance",
		});
		expect(h.settingsRepo.getMissedCheckDate("u1")).toBe("2026-12-15");
		expect(h.planCalls).toEqual(["2026-12-15..2026-12-15"]);

		// Watermark stops another plan read on a later tick the same day.
		await h.scheduler.runTick(new Date("2026-12-16T10:00:00.000Z"));
		expect(h.planCalls).toHaveLength(1);
	});

	it("leaves the missed watermark on provider_error and advances it on no_target", async () => {
		const providerError = harness({
			plan: {
				ok: false,
				reason: "provider_error",
				error: "intervals.icu unavailable",
			},
		});
		providerError.enableUser("u1", new Date("2026-12-14T10:00:00.000Z"));
		await providerError.scheduler.runTick(new Date("2026-12-16T09:30:00.000Z"));
		expect(providerError.settingsRepo.getMissedCheckDate("u1")).toBe(
			"2026-12-13",
		);
		expect(providerError.planCalls).toHaveLength(1);
		await providerError.scheduler.runTick(new Date("2026-12-16T09:45:00.000Z"));
		expect(providerError.planCalls).toHaveLength(2);
		expect(providerError.settingsRepo.getMissedCheckDate("u1")).toBe(
			"2026-12-13",
		);

		const noTarget = harness({
			plan: { ok: false, reason: "no_target" },
		});
		noTarget.enableUser("u1", new Date("2026-12-14T10:00:00.000Z"));
		await noTarget.scheduler.runTick(new Date("2026-12-16T09:30:00.000Z"));
		expect(noTarget.settingsRepo.getMissedCheckDate("u1")).toBe("2026-12-15");
	});

	it("does not check yesterday retroactively when enabled midday", async () => {
		const h = harness({
			plan: plan([workout({ date: "2026-12-15" })]),
		});
		h.enableUser("u1", new Date("2026-12-16T13:00:00.000Z"));
		expect(h.settingsRepo.getMissedCheckDate("u1")).toBe("2026-12-15");
		await h.scheduler.runTick(new Date("2026-12-16T13:05:00.000Z"));
		expect(h.planCalls).toHaveLength(0);
		expect(h.triggerRepo.listDue("2026-12-16T13:05:00.000Z")).toHaveLength(0);
	});

	it("skips non-ride missed checks unless intervals.icu is connected", async () => {
		const strength = workout({
			date: "2026-12-15",
			sport: "WeightTraining",
			focus: "Strength",
		});
		const disconnected = harness({ plan: plan([strength]) });
		disconnected.enableUser("u1", new Date("2026-12-14T10:00:00.000Z"));
		await disconnected.scheduler.runTick(new Date("2026-12-16T09:30:00.000Z"));
		expect(
			disconnected.triggerRepo.getByDedupeKey(
				"u1",
				"missed_workout:2026-12-15T10:00|strength",
			),
		).toBeNull();
		expect(disconnected.settingsRepo.getMissedCheckDate("u1")).toBe(
			"2026-12-15",
		);

		const connected = harness({
			plan: plan([strength]),
			intervalsConnected: true,
		});
		connected.enableUser("u1", new Date("2026-12-14T10:00:00.000Z"));
		await connected.scheduler.runTick(new Date("2026-12-16T09:30:00.000Z"));
		expect(
			connected.triggerRepo.getByDedupeKey(
				"u1",
				"missed_workout:2026-12-15T10:00|strength",
			)?.status,
		).toBe("pending");
	});

	it("does no trigger work when proactive is disabled, but still pumps and flushes", async () => {
		const h = harness({
			plan: plan([workout({ date: "2026-12-15" })]),
			hasHealth: () => true,
		});
		await h.scheduler.runTick(new Date("2026-12-16T13:00:00.000Z"));
		expect(h.planCalls).toHaveLength(0);
		expect(h.healthCalls).toHaveLength(0);
		expect(h.triggerRepo.listDue("2026-12-16T13:00:00.000Z")).toHaveLength(0);
		expect(h.pumpCalls).toBe(1);
		expect(h.flushCalls).toBe(1);
	});

	it("prunes retention on the tick", async () => {
		const h = harness();
		h.enableUser("u1");
		h.checkinRepo.insert({
			id: "old",
			userId: "u1",
			triggerId: "trigger-old",
			kind: "ride_debrief",
			title: "t",
			body: "b",
			subject: { type: "ride", rideKey: "strava:1" },
			status: "dismissed",
			createdAt: "2026-01-01T00:00:00.000Z",
		});
		await h.scheduler.runTick(new Date("2026-12-16T09:30:00.000Z"));
		expect(h.checkinRepo.getById("u1", "old")).toBeNull();
	});
});
