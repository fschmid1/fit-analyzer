import type {
	ActivitySummary,
	Interval,
	LapMarker,
	PlanWorkout,
	StoredRecord,
} from "@fit-analyzer/shared";
import { addDays } from "@fit-analyzer/shared";
import type { Database } from "bun:sqlite";
import { db } from "../db.js";
import { crossTrainingSessionRepo } from "./crossTrainingSessionRepo.js";
import { findUnmatchedPlannedWorkouts } from "./proactiveMatching.js";

/** Activity queries shared by proactive paths. */

/** Batch lookup so a check-in list resolves all ride links in one query. */
export async function resolveActivityIdsByRideKeys(
	userId: string,
	rideKeys: readonly string[],
): Promise<Map<string, string>> {
	const result = new Map<string, string>();
	const unique = Array.from(new Set(rideKeys));
	if (unique.length === 0) return result;
	const placeholders = unique.map(() => "?").join(", ");
	const rows = db
		.prepare(
			`SELECT ride_ref, id FROM activities
			  WHERE user_id = ? AND ride_ref IN (${placeholders})
			  ORDER BY created_at DESC`,
		)
		.all(userId, ...unique) as Array<{ ride_ref: string; id: string }>;
	for (const row of rows) {
		if (!result.has(row.ride_ref)) result.set(row.ride_ref, row.id);
	}
	return result;
}

export async function resolveRideKeyForActivity(
	userId: string,
	activityId: string,
): Promise<string | null> {
	const row = db
		.prepare("SELECT ride_ref FROM activities WHERE id = ? AND user_id = ?")
		.get(activityId, userId) as { ride_ref: string | null } | undefined;
	return row?.ride_ref ?? null;
}

export interface ProactiveActivity {
	id: string;
	summary: ActivitySummary;
	records: StoredRecord[];
	laps: LapMarker[];
	intervals: Interval[];
	analysis: string | null;
}

export interface ActivityForProactiveMatching {
	id: string;
	summary: ActivitySummary;
	records: Array<Pick<StoredRecord, "timestamp">>;
}

/**
 * Load activities in a local-date window around the target date. The window is
 * intentionally wider than one day because the `date` column is UTC for Strava
 * and local for intervals.icu; callers compare ride wall clocks instead.
 */
export function loadActivitiesInWindow(
	database: Database,
	userId: string,
	oldest: string,
	newest: string,
): ActivityForProactiveMatching[] {
	const rows = database
		.prepare(
			`SELECT id, summary, records FROM activities
			  WHERE user_id = ?
			    AND substr(date, 1, 10) >= ? AND substr(date, 1, 10) <= ?`,
		)
		.all(userId, oldest, newest) as Array<{
		id: string;
		summary: string;
		records: string;
	}>;
	return rows.map((row) => ({
		id: row.id,
		summary: JSON.parse(row.summary) as ActivitySummary,
		records: JSON.parse(row.records) as StoredRecord[],
	}));
}

/** Load activities for a user over an inclusive local-date window. */
export function loadActivitiesInWindowForUser(
	userId: string,
	oldest: string,
	newest: string,
): ActivityForProactiveMatching[] {
	return loadActivitiesInWindow(db, userId, oldest, newest);
}

export interface ProactiveSessionSummary {
	date: string;
	sport: string;
	durationSeconds: number;
	name: string;
}

/** Load cross-training sessions for a user over an inclusive local-date window. */
export function loadSessionsInWindow(
	userId: string,
	oldest: string,
	newest: string,
): ProactiveSessionSummary[] {
	return crossTrainingSessionRepo
		.listInRange(userId, oldest, newest)
		.map((session) => ({
			date: session.date,
			sport: session.sport,
			durationSeconds: session.durationSeconds,
			name: session.name,
		}));
}

export interface MissedWorkoutLoaderDeps {
	loadActivitiesInWindow: (
		userId: string,
		oldest: string,
		newest: string,
	) => ActivityForProactiveMatching[];
	loadSessionsInWindow: (
		userId: string,
		oldest: string,
		newest: string,
	) => ProactiveSessionSummary[];
	/** Whether a missing session means a missed workout on that day. */
	areSessionsKnown: (userId: string, date: string, timezone: string) => boolean;
}

export interface MissedWorkoutContext {
	unmatched: PlanWorkout[];
	activities: ActivityForProactiveMatching[];
	sessions: ProactiveSessionSummary[];
	sessionsKnown: boolean;
}

/** Shared missed-workout loader + matcher for scheduler candidates and runner rechecks. */
export function loadMissedWorkoutContext(
	deps: MissedWorkoutLoaderDeps,
	input: {
		userId: string;
		workouts: readonly PlanWorkout[];
		date: string;
		timezone: string;
	},
): MissedWorkoutContext {
	const oldest = addDays(input.date, -1);
	const newest = addDays(input.date, 1);
	const activities = deps.loadActivitiesInWindow(input.userId, oldest, newest);
	const sessions = deps.loadSessionsInWindow(input.userId, oldest, newest);
	const sessionsKnown = deps.areSessionsKnown(
		input.userId,
		input.date,
		input.timezone,
	);
	return {
		activities,
		sessions,
		sessionsKnown,
		unmatched: findUnmatchedPlannedWorkouts({
			workouts: input.workouts,
			date: input.date,
			activities,
			sessions,
			timezone: input.timezone,
			sessionsKnown,
		}),
	};
}

/** Load one ride with everything a debrief prompt needs, by stable ride_ref. */
export function loadProactiveActivityByRideKey(
	userId: string,
	rideKey: string,
	database: Database = db,
): ProactiveActivity | null {
	const row = database
		.prepare(
			`SELECT id, summary, records, laps, intervals, analysis
			   FROM activities WHERE user_id = ? AND ride_ref = ?
			   ORDER BY created_at DESC LIMIT 1`,
		)
		.get(userId, rideKey) as
		| {
				id: string;
				summary: string;
				records: string;
				laps: string;
				intervals: string;
				analysis: string | null;
		  }
		| undefined;
	if (!row) return null;
	return {
		id: row.id,
		summary: JSON.parse(row.summary) as ActivitySummary,
		records: JSON.parse(row.records) as StoredRecord[],
		laps: JSON.parse(row.laps) as LapMarker[],
		intervals: JSON.parse(row.intervals || "[]") as Interval[],
		analysis: row.analysis,
	};
}
