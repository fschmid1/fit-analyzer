import { addDays } from "@fit-analyzer/shared";
import type { CoachCheckinRepo } from "./coachCheckinRepo.js";
import { coachCheckinRepo } from "./coachCheckinRepo.js";
import type { CoachTriggerRepo } from "./coachTriggerRepo.js";
import { coachTriggerRepo } from "./coachTriggerRepo.js";
import { coachTriggerQueue } from "./coachTriggerQueue.js";
import { crossTrainingSessionRepo } from "./crossTrainingSessionRepo.js";
import { db } from "../db.js";
import { loadActivitiesInWindow } from "./proactiveActivityQueries.js";
import { getIntervalsIcuConnection } from "./intervalsIcuConnection.js";
import { hasHealthForLocalDate } from "./athleteHealthContext.js";
import {
	findUnmatchedPlannedWorkouts,
	proactiveWorkoutKey,
	rideWallClock,
} from "./proactiveMatching.js";
import { readProactivePlan } from "./proactivePlanContext.js";
import { flushAllPendingPushes } from "./proactivePush.js";
import {
	proactiveSettingsRepo,
	type ProactiveSettingsRepo,
} from "./proactiveSettings.js";
import { enqueueReadiness } from "./proactiveTriggers.js";
import { wallClockMinute, wallClockToInstant } from "./wallClock.js";

const TICK_INTERVAL_MS = 15 * 60 * 1000;
const RETENTION_DAYS = 90;
const MISSED_GRACE_HOUR = "12:00";

export interface ProactiveSchedulerDeps {
	settingsRepo: ProactiveSettingsRepo;
	triggerRepo: CoachTriggerRepo;
	checkinRepo: CoachCheckinRepo;
	readPlan: typeof readProactivePlan;
	hasHealth: (userId: string, localDate: string, timezone: string) => boolean;
	fetchOpenWearablesHealth: (userId: string) => Promise<unknown>;
	loadActivitiesInWindow: (
		userId: string,
		oldest: string,
		newest: string,
	) => Array<{
		id: string;
		summary: unknown;
		records: Array<{ timestamp: string }>;
	}>;
	loadSessionsInWindow: (
		userId: string,
		oldest: string,
		newest: string,
	) => Array<{ date: string; sport: string }>;
	isIntervalsIcuConnected: (userId: string) => boolean;
	pumpQueue: () => Promise<void>;
	flushPushes: () => Promise<void>;
	now?: () => Date;
}

function defaultLoadActivitiesInWindow(
	userId: string,
	oldest: string,
	newest: string,
) {
	return loadActivitiesInWindow(db, userId, oldest, newest);
}

export type ProactiveScheduler = ReturnType<typeof createProactiveScheduler>;

export function createProactiveScheduler(deps: ProactiveSchedulerDeps) {
	const now = () => deps.now?.() ?? new Date();

	async function runReadiness(
		candidate: ReturnType<ProactiveSettingsRepo["listCandidates"]>[number],
		nowDate: Date,
		today: string,
	): Promise<void> {
		if (!candidate.kinds.readiness) return;
		if (!candidate.hasPlanTarget || !candidate.timezone) return;
		const timezone = candidate.timezone;
		const key = `readiness:${today}`;
		const existing = deps.triggerRepo.getByDedupeKey(candidate.userId, key);
		if (existing) {
			const retryable =
				existing.status === "skipped" &&
				(existing.outcome === "no_health" ||
					existing.outcome === "plan_unavailable");
			if (!retryable) return;
		}

		let fresh = deps.hasHealth(candidate.userId, today, timezone);
		if (!fresh && candidate.healthSource !== "health_auto_export") {
			try {
				await deps.fetchOpenWearablesHealth(candidate.userId);
			} catch (error) {
				console.warn(
					`[proactive] OpenWearables fetch failed for ${candidate.userId}:`,
					error,
				);
			}
			fresh = deps.hasHealth(candidate.userId, today, timezone);
		}
		if (!fresh) return;

		enqueueReadiness(candidate.userId, {
			triggerRepo: deps.triggerRepo,
			settingsRepo: deps.settingsRepo,
			getTimezone: () => timezone,
			hasHealth: deps.hasHealth,
			now: nowDate,
		});
	}

	async function runMissedWorkoutCheck(
		candidate: ReturnType<ProactiveSettingsRepo["listCandidates"]>[number],
		nowDate: Date,
		today: string,
		yesterday: string,
	): Promise<void> {
		if (!candidate.kinds.missedWorkout) return;
		const watermark = deps.settingsRepo.getMissedCheckDate(candidate.userId);
		if (watermark != null && watermark >= yesterday) return;
		if (!candidate.hasPlanTarget || !candidate.timezone) {
			// Runtime skip: advance for the day so it does not retry every tick.
			deps.settingsRepo.setMissedCheckDate(candidate.userId, yesterday);
			return;
		}
		const timezone = candidate.timezone;

		const planRead = await deps.readPlan(
			candidate.userId,
			yesterday,
			yesterday,
		);
		if (!planRead.ok) {
			if (planRead.reason === "provider_error") {
				console.error(
					`[proactive] Missed-workout plan read failed for ${candidate.userId}: ${planRead.error ?? "provider error"}`,
				);
				return;
			}
			// no_target / no_timezone: advance so it does not retry every tick.
			deps.settingsRepo.setMissedCheckDate(candidate.userId, yesterday);
			return;
		}

		const oldest = addDays(yesterday, -1);
		const newest = addDays(yesterday, 1);
		const activities = deps.loadActivitiesInWindow(
			candidate.userId,
			oldest,
			newest,
		);
		const sessions = deps.loadSessionsInWindow(
			candidate.userId,
			oldest,
			newest,
		);
		const intervalsConnected = deps.isIntervalsIcuConnected(candidate.userId);
		const unmatched = findUnmatchedPlannedWorkouts({
			workouts: planRead.plan.workouts,
			date: yesterday,
			activities,
			sessions,
			timezone,
			intervalsIcuConnected: intervalsConnected,
		});
		// The 09:00 candidate waits for today's 12:00 local grace time before
		// the runner re-verifies whether a late sync landed.
		const nextAttemptAt =
			wallClockToInstant(
				`${today}T${MISSED_GRACE_HOUR}:00`,
				timezone,
			)?.toISOString() ?? null;
		const triggers = unmatched.map((workout) => {
			const workoutKey = proactiveWorkoutKey(workout);
			return {
				kind: "missed_workout" as const,
				dedupeKey: `missed_workout:${workoutKey}`,
				payload: { date: yesterday, workoutKey },
				nextAttemptAt,
			};
		});
		deps.triggerRepo.insertMissedCandidatesAndAdvanceWatermark(
			candidate.userId,
			yesterday,
			triggers,
			nowDate.toISOString(),
		);
	}

	async function runTick(nowDate = now()): Promise<void> {
		const candidates = deps.settingsRepo.listCandidates();
		for (const candidate of candidates) {
			try {
				const timezone =
					candidate.timezone ?? candidate.scheduleTimezone ?? "UTC";
				const wall = wallClockMinute(nowDate, timezone);
				const today = wall.slice(0, 10);
				const localTime = wall.slice(11, 16);
				const yesterday = addDays(today, -1);

				if (localTime >= "07:00") {
					await runReadiness(candidate, nowDate, today);
				}
				if (localTime >= "09:00") {
					await runMissedWorkoutCheck(candidate, nowDate, today, yesterday);
				}
			} catch (error) {
				console.error(
					`[proactive] Scheduler candidate ${candidate.userId} failed:`,
					error,
				);
			}
		}

		await deps.pumpQueue();
		await deps.flushPushes();

		const cutoff = new Date(
			nowDate.getTime() - RETENTION_DAYS * 24 * 60 * 60 * 1000,
		).toISOString();
		deps.checkinRepo.pruneRetention(cutoff);
	}

	return { runTick };
}

export const proactiveScheduler = createProactiveScheduler({
	settingsRepo: proactiveSettingsRepo,
	triggerRepo: coachTriggerRepo,
	checkinRepo: coachCheckinRepo,
	readPlan: readProactivePlan,
	hasHealth: hasHealthForLocalDate,
	fetchOpenWearablesHealth: async (userId) => {
		const { getRawHealthContext } = await import("./owClient.js");
		return getRawHealthContext(userId);
	},
	loadActivitiesInWindow: defaultLoadActivitiesInWindow,
	loadSessionsInWindow: (userId, oldest, newest) =>
		crossTrainingSessionRepo
			.listInRange(userId, oldest, newest)
			.map((session) => ({ date: session.date, sport: session.sport })),
	isIntervalsIcuConnected: (userId) => {
		const connection = getIntervalsIcuConnection(userId);
		return Boolean(connection?.api_key) && connection?.key_valid !== 0;
	},
	pumpQueue: () => coachTriggerQueue.pump(),
	flushPushes: flushAllPendingPushes,
});

/** Run one scheduler pass. Exported for tests and the startup catch-up. */
export function runProactiveTick(nowDate = new Date()): Promise<void> {
	return proactiveScheduler.runTick(nowDate);
}

/** Register the 15-minute unref'd tick. Returns a disposer for tests. */
export function startProactiveScheduler(): () => void {
	const timer = setInterval(() => {
		void runProactiveTick().catch((error) => {
			console.error("[proactive] Tick failed:", error);
		});
	}, TICK_INTERVAL_MS);
	timer.unref?.();
	console.log("[proactive] Scheduler registered (15-minute tick)");
	return () => clearInterval(timer);
}
