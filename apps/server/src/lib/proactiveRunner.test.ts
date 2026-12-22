import { describe, expect, it } from "bun:test";
import type {
	ActivitySummary,
	PlanWorkout,
	StoredRecord,
	ToolDefinition,
} from "@fit-analyzer/shared";
import { createTestDb } from "./testDb.js";
import { createCoachCheckinRepo } from "./coachCheckinRepo.js";
import {
	createCoachTriggerRepo,
	type CoachTrigger,
} from "./coachTriggerRepo.js";
import { createProactiveSettingsRepo } from "./proactiveSettings.js";
import {
	createProactiveRunner,
	type ProactiveActivity,
	type ProactiveRunnerDeps,
} from "./proactiveRunner.js";
import type { ProactivePlanRead } from "./proactivePlanContext.js";
import type {
	ServerCoachRunOptions,
	ServerCoachRunResult,
} from "./runServerCoachRun.js";

const NOW = new Date("2026-12-16T10:00:00.000Z");

function summary(overrides: Partial<ActivitySummary> = {}): ActivitySummary {
	return {
		date: "2026-12-16",
		totalTimerTime: 3600,
		totalDistanceKm: 40,
		avgPower: 210,
		normalizedPower: 220,
		maxPower: 400,
		avgHeartRate: 150,
		maxHeartRate: 175,
		avgCadence: 85,
		normalizedCadence: 86,
		totalWork: 800,
		peak1minPower: 350,
		peak5minPower: 300,
		peak20minPower: 240,
		...overrides,
	};
}

function recordsAt(iso: string): StoredRecord[] {
	return [
		{
			timestamp: iso,
			elapsedSeconds: 0,
			power: 200,
			heartRate: 140,
			cadence: 85,
			speed: 30,
			gradient: 0,
			lat: null,
			lng: null,
		},
	];
}

function workout(overrides: Partial<PlanWorkout> = {}): PlanWorkout {
	return {
		id: "w1",
		date: "2026-12-16",
		startTime: "10:00",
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

function activity(
	overrides: Partial<ProactiveActivity> = {},
): ProactiveActivity {
	return {
		id: "act-1",
		rideRef: "strava:1",
		summary: summary(),
		records: recordsAt("2026-12-16T10:05:00.000Z"),
		laps: [],
		intervals: [],
		analysis: "## Highlights\n- Strong ride.",
		...overrides,
	};
}

interface HarnessOptions {
	plan?: ProactivePlanRead;
	activities?: ProactiveActivity[];
	coachResult?: (
		options: ServerCoachRunOptions,
	) => Promise<ServerCoachRunResult>;
	hasHealth?: boolean;
	healthFormatted?: string;
	topic?: string;
	intervalsConnected?: boolean;
}

function harness(options: HarnessOptions = {}) {
	const db = createTestDb();
	const triggerRepo = createCoachTriggerRepo(db);
	const settingsRepo = createProactiveSettingsRepo(db);
	settingsRepo.update("u1", { enabled: true }, NOW);
	const runCalls: ServerCoachRunOptions[] = [];
	const flushes: string[] = [];
	const activities = options.activities ?? [activity()];
	const plan: ProactivePlanRead = options.plan ?? {
		ok: true,
		plan: {
			connected: true,
			timezone: "UTC",
			today: "2026-12-16",
			primary: "intervalsIcu",
			targets: [],
			workouts: [workout()],
		},
	};

	const deps: ProactiveRunnerDeps = {
		triggerRepo,
		settingsRepo,
		getTimezone: () => "UTC",
		getTopic: () => options.topic ?? "topic",
		readPlan: async () => plan,
		hasHealth: () => options.hasHealth ?? true,
		resolveHealth: async () => ({
			context:
				options.hasHealth === false
					? null
					: {
							rhr: null,
							hrv: null,
							respiratoryRate: null,
							spo2: null,
							temperature: null,
							morningHeartRate: null,
							sleep: null,
							bodyComposition: null,
						},
			sourceLabel: "OpenWearables",
			formatted: options.healthFormatted ?? "- Last Night's Sleep: 7h 00m",
			newestRelevantDate: "2026-12-16",
		}),
		loadActivityByRideKey: async (_userId, rideKey) =>
			activities.find((a) => a.rideRef === rideKey) ?? null,
		loadActivitiesInWindow: () => activities,
		loadSessionsInWindow: () => [],
		isIntervalsIcuConnected: () => options.intervalsConnected ?? false,
		getTools: () =>
			[
				{
					name: "activity_lookup",
					description: "allowed",
					parameters: { type: "object", properties: {}, required: [] },
				},
				{
					name: "sync_training_plan",
					description: "not allowed",
					parameters: { type: "object", properties: {}, required: [] },
				},
			] satisfies ToolDefinition[],
		buildSystemPrompt: () => "proactive system",
		runCoach: async (runOptions) => {
			runCalls.push(runOptions);
			if (runOptions.beforeProvider && !runOptions.beforeProvider()) {
				return {
					ok: false,
					reason: "daily_cap",
					error: "Daily model-call cap reached",
				};
			}
			if (options.coachResult) return options.coachResult(runOptions);
			return {
				ok: true,
				text: "You hit all four efforts. Next: add 30 s to each rep on Thursday.",
				toolCalls: [
					{
						id: "tc1",
						name: "activity_lookup",
						arguments: {},
						status: "done",
						result: {
							id: "tc1",
							name: "activity_lookup",
							content: "ok",
							display: null,
						},
					},
					{
						id: "tc2",
						name: "record_training_note",
						arguments: {},
						status: "done",
						result: {
							id: "tc2",
							name: "record_training_note",
							content: "Saved",
							display: null,
						},
					},
					{
						id: "tc3",
						name: "health_data",
						arguments: {},
						status: "error",
						result: {
							id: "tc3",
							name: "health_data",
							content: "",
							display: null,
							error: "nope",
						},
					},
				],
			};
		},
		flushPushes: async (userId) => {
			flushes.push(userId);
		},
		now: () => NOW,
	};

	const runner = createProactiveRunner(deps);
	const claim = (
		kind: CoachTrigger["kind"],
		dedupeKey: string,
		payload: Record<string, unknown>,
		attempt = 1,
	): CoachTrigger => {
		const inserted = triggerRepo.insertOrReArm({
			userId: "u1",
			kind,
			dedupeKey,
			payload,
			createdAt: "2026-12-16T09:00:00.000Z",
		}).trigger;
		let current = triggerRepo.claim(inserted.id, "2026-12-16T09:00:00.000Z");
		if (!current) throw new Error("claim failed");
		for (let i = 1; i < attempt; i++) {
			triggerRepo.scheduleRetry(
				current.id,
				"retry",
				"2026-12-16T09:00:00.000Z",
			);
			const next = triggerRepo.claim(current.id, "2026-12-16T09:00:00.000Z");
			if (!next) throw new Error("re-claim failed");
			current = next;
		}
		return current;
	};

	const checkinRepo = createCoachCheckinRepo(db);
	return {
		db,
		triggerRepo,
		checkinRepo,
		settingsRepo,
		runner,
		runCalls,
		flushes,
		claim,
	};
}

describe("proactiveRunner", () => {
	it("stores a ride debrief check-in, completes the trigger and flushes pushes", async () => {
		const h = harness();
		const trigger = h.claim("ride_debrief", "ride_debrief:strava:1", {
			rideKey: "strava:1",
			activityId: "act-1",
		});
		await h.runner.runTrigger(trigger);

		const done = h.triggerRepo.getById(trigger.id);
		expect(done?.status).toBe("done");
		expect(done?.checkinId).toBeTruthy();
		const checkin = h.checkinRepo.getById("u1", done?.checkinId as string);
		expect(checkin?.title).toBe("Ride debrief · Threshold 4×8");
		expect(checkin?.body).toContain("four efforts");
		expect(checkin?.pushStatus).toBe("pending");
		expect(checkin?.toolCalls.map((t) => t.name)).toEqual(["activity_lookup"]);
		expect(h.flushes).toEqual(["u1"]);
		expect(h.runCalls).toHaveLength(1);
		expect(h.runCalls[0]?.allowedToolNames).toContain("record_training_note");
		expect(h.runCalls[0]?.tools.map((t) => t.name)).toEqual([
			"activity_lookup",
		]);
	});

	it("retries empty text once with a 15-minute backoff, then marks failed", async () => {
		const h = harness({
			coachResult: async () => ({ ok: true, text: "   ", toolCalls: [] }),
		});
		const first = h.claim("ride_debrief", "ride_debrief:strava:1", {
			rideKey: "strava:1",
		});
		await h.runner.runTrigger(first);
		const retried = h.triggerRepo.getById(first.id);
		expect(retried?.status).toBe("pending");
		expect(retried?.outcome).toBe("empty_reply");
		expect(retried?.nextAttemptAt).toBe("2026-12-16T10:15:00.000Z");

		const second = h.claim(
			"ride_debrief",
			"ride_debrief:strava:1",
			{
				rideKey: "strava:1",
			},
			2,
		);
		await h.runner.runTrigger(second);
		const failed = h.triggerRepo.getById(first.id);
		expect(failed?.status).toBe("failed");
		expect(failed?.outcome).toBe("empty_reply");
	});

	it("handles timeout/provider failures as retryable, missing key and cap as skipped", async () => {
		const timeout = harness({
			coachResult: async () => ({
				ok: false,
				reason: "timeout",
				error: "timed out",
			}),
		});
		const t1 = timeout.claim("ride_debrief", "ride_debrief:strava:1", {
			rideKey: "strava:1",
		});
		await timeout.runner.runTrigger(t1);
		expect(timeout.triggerRepo.getById(t1.id)?.status).toBe("pending");
		expect(timeout.triggerRepo.getById(t1.id)?.outcome).toBe("timeout");

		const missingKey = harness({
			coachResult: async () => ({
				ok: false,
				reason: "missing_api_key",
				error: "OPENROUTER_KEY is not configured",
			}),
		});
		const t2 = missingKey.claim("ride_debrief", "ride_debrief:strava:1", {
			rideKey: "strava:1",
		});
		await missingKey.runner.runTrigger(t2);
		expect(missingKey.triggerRepo.getById(t2.id)?.status).toBe("skipped");
		expect(missingKey.triggerRepo.getById(t2.id)?.outcome).toBe(
			"missing_api_key",
		);

		const capped = harness();
		for (let i = 0; i < 4; i++) {
			capped.triggerRepo.consumeDailyCap("u1", "2026-12-16", 4);
		}
		const t3 = capped.claim("ride_debrief", "ride_debrief:strava:1", {
			rideKey: "strava:1",
		});
		await capped.runner.runTrigger(t3);
		expect(capped.triggerRepo.getById(t3.id)?.status).toBe("skipped");
		expect(capped.triggerRepo.getById(t3.id)?.outcome).toBe("daily_cap");
	});

	it("skips pre-model failures without calling the model", async () => {
		const disabled = harness();
		disabled.settingsRepo.update("u1", { enabled: false }, NOW);
		const t1 = disabled.claim("ride_debrief", "ride_debrief:strava:1", {
			rideKey: "strava:1",
		});
		await disabled.runner.runTrigger(t1);
		expect(disabled.triggerRepo.getById(t1.id)?.outcome).toBe("disabled");
		expect(disabled.runCalls).toHaveLength(0);

		const unplanned = harness({
			plan: {
				ok: true,
				plan: {
					connected: true,
					timezone: "UTC",
					today: "2026-12-16",
					primary: "intervalsIcu",
					targets: [],
					workouts: [workout({ date: "2026-12-17" })],
				},
			},
		});
		const t2 = unplanned.claim("ride_debrief", "ride_debrief:strava:1", {
			rideKey: "strava:1",
		});
		await unplanned.runner.runTrigger(t2);
		expect(unplanned.triggerRepo.getById(t2.id)?.outcome).toBe(
			"unplanned_ride",
		);
		expect(unplanned.runCalls).toHaveLength(0);

		const stale = harness({
			activities: [
				activity({ records: recordsAt("2026-12-13T10:00:00.000Z") }),
			],
		});
		const t3 = stale.claim("ride_debrief", "ride_debrief:strava:1", {
			rideKey: "strava:1",
		});
		await stale.runner.runTrigger(t3);
		expect(stale.triggerRepo.getById(t3.id)?.outcome).toBe("stale_ride");
		expect(stale.runCalls).toHaveLength(0);

		const noPlanWorkout = harness({
			plan: {
				ok: true,
				plan: {
					connected: true,
					timezone: "UTC",
					today: "2026-12-16",
					primary: "intervalsIcu",
					targets: [],
					workouts: [],
				},
			},
		});
		const t4 = noPlanWorkout.claim("readiness", "readiness:2026-12-16", {
			date: "2026-12-16",
		});
		await noPlanWorkout.runner.runTrigger(t4);
		expect(noPlanWorkout.triggerRepo.getById(t4.id)?.outcome).toBe(
			"no_planned_workout",
		);
		expect(noPlanWorkout.runCalls).toHaveLength(0);

		const noHealth = harness({ hasHealth: false });
		const t5 = noHealth.claim("readiness", "readiness:2026-12-16", {
			date: "2026-12-16",
		});
		await noHealth.runner.runTrigger(t5);
		expect(noHealth.triggerRepo.getById(t5.id)?.outcome).toBe("no_health");
		expect(noHealth.runCalls).toHaveLength(0);
	});

	it("retries a transient plan provider error without calling the model", async () => {
		const h = harness({
			plan: {
				ok: false,
				reason: "provider_error",
				error: "plan provider unavailable",
			},
		});
		const trigger = h.claim("ride_debrief", "ride_debrief:strava:1", {
			rideKey: "strava:1",
		});
		await h.runner.runTrigger(trigger);
		const retried = h.triggerRepo.getById(trigger.id);
		expect(retried?.status).toBe("pending");
		expect(retried?.outcome).toBe("plan_provider_error");
		expect(retried?.nextAttemptAt).toBe("2026-12-16T10:15:00.000Z");
		expect(h.runCalls).toHaveLength(0);
	});

	it("re-checks settings after the model call and skips storing a check-in", async () => {
		const h = harness({
			coachResult: async () => {
				h.settingsRepo.update("u1", { enabled: false }, NOW);
				return { ok: true, text: "Debrief body.", toolCalls: [] };
			},
		});
		const trigger = h.claim("ride_debrief", "ride_debrief:strava:1", {
			rideKey: "strava:1",
		});
		await h.runner.runTrigger(trigger);
		expect(h.triggerRepo.getById(trigger.id)?.status).toBe("skipped");
		expect(h.triggerRepo.getById(trigger.id)?.outcome).toBe("disabled");
		expect(h.checkinRepo.list("u1").items).toHaveLength(0);
	});

	it("skips a missed workout completed late or changed during the grace window", async () => {
		const yesterdayWorkout = workout({
			date: "2026-12-15",
			startTime: "10:00",
			focus: "Endurance",
		});
		const completedLate = harness({
			plan: {
				ok: true,
				plan: {
					connected: true,
					timezone: "UTC",
					today: "2026-12-16",
					primary: "intervalsIcu",
					targets: [],
					workouts: [yesterdayWorkout],
				},
			},
			activities: [
				activity({
					records: recordsAt("2026-12-15T10:02:00.000Z"),
				}),
			],
		});
		const key = "2026-12-15T10:00|endurance";
		const t1 = completedLate.claim("missed_workout", `missed_workout:${key}`, {
			date: "2026-12-15",
			workoutKey: key,
		});
		await completedLate.runner.runTrigger(t1);
		expect(completedLate.triggerRepo.getById(t1.id)?.outcome).toBe(
			"completed_late",
		);
		expect(completedLate.runCalls).toHaveLength(0);

		const moved = harness({
			plan: {
				ok: true,
				plan: {
					connected: true,
					timezone: "UTC",
					today: "2026-12-16",
					primary: "intervalsIcu",
					targets: [],
					workouts: [workout({ ...yesterdayWorkout, focus: "Moved" })],
				},
			},
		});
		const t2 = moved.claim("missed_workout", `missed_workout:${key}`, {
			date: "2026-12-15",
			workoutKey: key,
		});
		await moved.runner.runTrigger(t2);
		expect(moved.triggerRepo.getById(t2.id)?.outcome).toBe("workout_changed");
		expect(moved.runCalls).toHaveLength(0);
	});

	it("re-verifies a missed workout after the model call before storing", async () => {
		const yesterdayWorkout = workout({
			date: "2026-12-15",
			startTime: "10:00",
			focus: "Endurance",
		});
		const db = createTestDb();
		const triggerRepo = createCoachTriggerRepo(db);
		const checkinRepo = createCoachCheckinRepo(db);
		const settingsRepo = createProactiveSettingsRepo(db);
		settingsRepo.update("u1", { enabled: true }, NOW);
		let planCalls = 0;
		let runCalls = 0;
		const runner = createProactiveRunner({
			triggerRepo,
			settingsRepo,
			getTimezone: () => "UTC",
			getTopic: () => "topic",
			readPlan: async () => {
				planCalls++;
				return {
					ok: true,
					plan: {
						connected: true,
						timezone: "UTC",
						today: "2026-12-16",
						primary: "intervalsIcu",
						targets: [],
						workouts: planCalls === 1 ? [yesterdayWorkout] : [],
					},
				};
			},
			hasHealth: () => true,
			resolveHealth: async () => ({
				context: {
					rhr: null,
					hrv: null,
					respiratoryRate: null,
					spo2: null,
					temperature: null,
					morningHeartRate: null,
					sleep: null,
					bodyComposition: null,
				},
				sourceLabel: "OpenWearables",
				formatted: "health",
				newestRelevantDate: null,
			}),
			loadActivityByRideKey: async () => null,
			loadActivitiesInWindow: () => [],
			loadSessionsInWindow: () => [],
			isIntervalsIcuConnected: () => true,
			getTools: () => [],
			buildSystemPrompt: () => "system",
			runCoach: async (runOptions) => {
				runCalls++;
				if (runOptions.beforeProvider) runOptions.beforeProvider();
				return { ok: true, text: "Missed it — move it.", toolCalls: [] };
			},
			flushPushes: async () => {},
			now: () => NOW,
		});
		const key = "2026-12-15T10:00|endurance";
		const inserted = triggerRepo.insertOrReArm({
			userId: "u1",
			kind: "missed_workout",
			dedupeKey: `missed_workout:${key}`,
			payload: { date: "2026-12-15", workoutKey: key },
		}).trigger;
		const claimed = triggerRepo.claim(inserted.id, NOW.toISOString());
		if (!claimed) throw new Error("expected claimed trigger");
		await runner.runTrigger(claimed);
		expect(runCalls).toBe(1);
		expect(triggerRepo.getById(inserted.id)?.outcome).toBe("workout_changed");
		expect(checkinRepo.list("u1").items).toHaveLength(0);
	});

	it("skips readiness when the resolved health context is not dated today", async () => {
		const h = harness({
			plan: {
				ok: true,
				plan: {
					connected: true,
					timezone: "UTC",
					today: "2026-12-16",
					primary: "intervalsIcu",
					targets: [],
					workouts: [workout({ startTime: "18:00" })],
				},
			},
			hasHealth: true,
		});
		const original = h.runner;
		// Replace the fake resolver through a fresh runner with stale date.
		const staleRunner = createProactiveRunner({
			triggerRepo: h.triggerRepo,
			settingsRepo: h.settingsRepo,
			getTimezone: () => "UTC",
			getTopic: () => "topic",
			readPlan: async () => ({
				ok: true,
				plan: {
					connected: true,
					timezone: "UTC",
					today: "2026-12-16",
					primary: "intervalsIcu",
					targets: [],
					workouts: [workout({ startTime: "18:00" })],
				},
			}),
			hasHealth: () => true,
			resolveHealth: async () => ({
				context: {
					rhr: null,
					hrv: null,
					respiratoryRate: null,
					spo2: null,
					temperature: null,
					morningHeartRate: null,
					sleep: null,
					bodyComposition: null,
				},
				sourceLabel: "Health Auto Export",
				formatted: "stale health",
				newestRelevantDate: "2026-12-15",
			}),
			loadActivityByRideKey: async () => null,
			loadActivitiesInWindow: () => [],
			loadSessionsInWindow: () => [],
			isIntervalsIcuConnected: () => false,
			getTools: () => [],
			buildSystemPrompt: () => "system",
			runCoach: async () => {
				throw new Error("should not call model");
			},
			flushPushes: async () => {},
			now: () => NOW,
		});
		expect(original).toBeDefined();
		const trigger = h.claim("readiness", "readiness:2026-12-16", {
			date: "2026-12-16",
		});
		await staleRunner.runTrigger(trigger);
		expect(h.triggerRepo.getById(trigger.id)?.outcome).toBe("no_health");
	});

	it("stores a readiness check-in with a generic readiness push policy", async () => {
		const h = harness({
			plan: {
				ok: true,
				plan: {
					connected: true,
					timezone: "UTC",
					today: "2026-12-16",
					primary: "intervalsIcu",
					targets: [],
					workouts: [workout({ startTime: "18:00" })],
				},
			},
			coachResult: async () => ({
				ok: true,
				text: "Keep today's threshold session but cut it to two reps.",
				toolCalls: [],
			}),
		});
		const trigger = h.claim("readiness", "readiness:2026-12-16", {
			date: "2026-12-16",
		});
		await h.runner.runTrigger(trigger);
		const checkin = h.checkinRepo.list("u1").items[0];
		expect(checkin?.kind).toBe("readiness");
		expect(checkin?.title).toBe("Readiness · Threshold 4×8");
		expect(checkin?.subject).toEqual({ type: "date", date: "2026-12-16" });
	});
});
