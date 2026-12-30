import type { ActivitySummary, StoredRecord } from "@fit-analyzer/shared";
import type { Database } from "bun:sqlite";
import { db } from "../db.js";
import { coachTriggerRepo, type CoachTriggerRepo } from "./coachTriggerRepo.js";
import { hasHealthForLocalDate } from "./athleteHealthContext.js";
import { localDateInTimezone, localTimeInTimezone } from "./wallClock.js";
import { rideReferenceFromSourceColumns } from "./rideReference.js";
import { rideFreshness } from "./proactiveMatching.js";
import {
	proactiveSettingsRepo,
	type ProactiveSettingsRepo,
} from "./proactiveSettings.js";
import { getTrainingTimezone } from "./trainingTimezone.js";

export interface RideDebriefEnqueueDeps {
	triggerRepo?: CoachTriggerRepo;
	settingsRepo?: ProactiveSettingsRepo;
	getTimezone?: (userId: string) => string | null;
	now?: Date;
	database?: Database;
}

/**
 * After an Activity analysis report (and its hidden filing call) settles,
 * queue a ride debrief when proactive coach is enabled for fresh rides.
 * Settings/freshness/dedupe only; plan matching and target checks happen at
 * run time before any model call. Failure-isolated by the caller.
 */
export function maybeEnqueueRideDebrief(
	userId: string,
	activityId: string,
	deps: RideDebriefEnqueueDeps = {},
): boolean {
	const settingsRepo = deps.settingsRepo ?? proactiveSettingsRepo;
	const settings = settingsRepo.get(userId);
	if (!settings.enabled || !settings.kinds.rideDebrief) return false;

	const database = deps.database ?? db;
	const row = database
		.prepare(
			`SELECT ride_ref, records, summary,
			        strava_activity_id, wahoo_activity_id, intervals_icu_activity_id
			   FROM activities WHERE id = ? AND user_id = ?`,
		)
		.get(activityId, userId) as
		| {
				ride_ref: string | null;
				records: string;
				summary: string;
				strava_activity_id: string | null;
				wahoo_activity_id: string | null;
				intervals_icu_activity_id: string | null;
		  }
		| undefined;
	if (!row) return false;

	const records = JSON.parse(row.records) as StoredRecord[];
	const summary = JSON.parse(row.summary) as ActivitySummary;
	const timezone =
		(deps.getTimezone
			? deps.getTimezone(userId)
			: getTrainingTimezone(userId)) || "UTC";
	const now = deps.now ?? new Date();
	const freshness = rideFreshness(records, timezone, now);
	if (!freshness?.isFresh) return false;

	let rideKey = row.ride_ref;
	if (!rideKey) {
		rideKey = rideReferenceFromSourceColumns({
			columns: {
				stravaActivityId: row.strava_activity_id,
				wahooActivityId: row.wahoo_activity_id,
				intervalsIcuActivityId: row.intervals_icu_activity_id,
			},
			records,
			summary,
		});
		database
			.prepare(
				"UPDATE activities SET ride_ref = ? WHERE id = ? AND user_id = ?",
			)
			.run(rideKey, activityId, userId);
	}

	const repo = deps.triggerRepo ?? coachTriggerRepo;
	repo.insertOrReArm({
		userId,
		kind: "ride_debrief",
		dedupeKey: `ride_debrief:${rideKey}`,
		payload: { rideKey, activityId },
		createdAt: now.toISOString(),
	});
	return true;
}

export const READINESS_RETRYABLE_OUTCOMES = [
	"no_health",
	"plan_unavailable",
] as const;

export function isRetryableReadinessOutcome(
	outcome: string | null | undefined,
): boolean {
	return READINESS_RETRYABLE_OUTCOMES.some((value) => value === outcome);
}

/**
 * The earliest local time for a readiness check-in. There is one a day, so it
 * must not go out on what the phone knows before the night is over.
 */
export const READINESS_EARLIEST_TIME = "07:00";

export interface ReadinessEnqueueDeps {
	triggerRepo?: CoachTriggerRepo;
	settingsRepo?: ProactiveSettingsRepo;
	getTimezone?: (userId: string) => string | null;
	hasHealth?: (userId: string, localDate: string, timezone: string) => boolean;
	now?: Date;
}

/**
 * Queue today's readiness check-in only when proactive readiness is enabled,
 * the local time has come and fresh qualifying health data for today exists.
 * Before that time the data waits for the scheduler. Re-arms retryable skips
 * (`no_health`, `plan_unavailable`); done and `no_planned_workout` stay closed.
 */
export function enqueueReadiness(
	userId: string,
	deps: ReadinessEnqueueDeps = {},
): boolean {
	const settingsRepo = deps.settingsRepo ?? proactiveSettingsRepo;
	const settings = settingsRepo.get(userId);
	if (!settings.enabled || !settings.kinds.readiness) return false;
	const timezone =
		(deps.getTimezone
			? deps.getTimezone(userId)
			: getTrainingTimezone(userId)) || "UTC";
	const now = deps.now ?? new Date();
	if (localTimeInTimezone(now, timezone) < READINESS_EARLIEST_TIME)
		return false;
	const today = localDateInTimezone(now, timezone);
	const hasHealth = deps.hasHealth ?? hasHealthForLocalDate;
	if (!hasHealth(userId, today, timezone)) return false;

	const repo = deps.triggerRepo ?? coachTriggerRepo;
	const result = repo.insertOrReArm(
		{
			userId,
			kind: "readiness",
			dedupeKey: `readiness:${today}`,
			payload: { date: today },
			createdAt: now.toISOString(),
		},
		[...READINESS_RETRYABLE_OUTCOMES],
	);
	return result.inserted || result.rearmed;
}

/**
 * Run a side effect once a promise settles (success, failure or timeout),
 * swallowing failures so a filing error never breaks the analysis hook.
 */
export function runAfterSettles(
	promise: Promise<unknown>,
	onSettled: () => void,
	logLabel = "[proactive]",
): void {
	void promise
		.catch((error) => {
			console.error(`${logLabel} Filing settled with an error:`, error);
		})
		.finally(() => {
			try {
				onSettled();
			} catch (error) {
				console.error(`${logLabel} Post-filing hook failed:`, error);
			}
		});
}
