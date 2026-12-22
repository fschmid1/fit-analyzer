import { addDays } from "@fit-analyzer/shared";
import type { CoachCheckinRepo } from "./coachCheckinRepo.js";
import { coachCheckinRepo } from "./coachCheckinRepo.js";
import type { CoachTriggerRepo } from "./coachTriggerRepo.js";
import { coachTriggerRepo } from "./coachTriggerRepo.js";
import { coachTriggerQueue } from "./coachTriggerQueue.js";
import {
	type ActivityForProactiveMatching,
	loadActivitiesInWindowForUser,
	loadSessionsInWindow,
} from "./proactiveActivityQueries.js";
import { isIntervalsIcuConnected } from "./planTargets.js";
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
	) => ActivityForProactiveMatching[];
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
			hasHealth: () => fresh,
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
			triggers,
			() => deps.settingsRepo.setMissedCheckDate(candidate.userId, yesterday),
			nowDate.toISOString(),
		);
	}

	async function forEachCandidate(
		candidates: ReturnType<ProactiveSettingsRepo["listCandidates"]>,
		nowDate: Date,
		minLocalTime: string,
		label: string,
		run: (
			candidate: ReturnType<ProactiveSettingsRepo["listCandidates"]>[number],
			today: string,
		) => Promise<void>,
	): Promise<void> {
		for (const candidate of candidates) {
			try {
				const timezone =
					candidate.timezone ?? candidate.scheduleTimezone ?? "UTC";
				const wall = wallClockMinute(nowDate, timezone);
				const today = wall.slice(0, 10);
				const localTime = wall.slice(11, 16);
				if (localTime >= minLocalTime) {
					await run(candidate, today);
				}
			} catch (error) {
				console.error(
					`[proactive] Scheduler ${label} ${candidate.userId} failed:`,
					error,
				);
			}
		}
	}

	async function runTick(nowDate = now()): Promise<void> {
		const candidates = deps.settingsRepo.listCandidateSnapshot();
		await forEachCandidate(
			candidates.all,
			nowDate,
			"07:00",
			"candidate",
			(candidate, today) => runReadiness(candidate, nowDate, today),
		);
		await forEachCandidate(
			candidates.missed,
			nowDate,
			"09:00",
			"missed candidate",
			(candidate, today) =>
				runMissedWorkoutCheck(candidate, nowDate, today, addDays(today, -1)),
		);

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
	loadActivitiesInWindow: loadActivitiesInWindowForUser,
	loadSessionsInWindow,
	isIntervalsIcuConnected,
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
