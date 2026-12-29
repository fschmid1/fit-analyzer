import type { Database } from "bun:sqlite";
import type { CrossTrainingSession } from "@fit-analyzer/shared";
import { db } from "../db.js";

/**
 * Completed non-ride training sessions (strength, run, swim, …) as summaries,
 * from intervals.icu and from Apple Health. Kept apart from `activities` on
 * purpose: an Activity is a ride analysed from per-second records, while a
 * session is context — duration, heart rate, training load — for the coach and
 * history.
 *
 * Upserts are idempotent by (user, source, source activity id), so the poller
 * and the backfill can re-see the same session without duplicating it.
 *
 * One workout often arrives from both. Both rows are kept, and every read shows
 * the intervals.icu one, which knows more. So it does not matter which came
 * first, and either can be changed or deleted by its own source.
 */

export type CrossTrainingSource = "intervals-icu" | "apple-health";

export interface CrossTrainingSessionInput {
	userId: string;
	/** YYYY-MM-DD in the athlete's training timezone. */
	date: string;
	startTime: string | null;
	/** intervals.icu activity type, e.g. "WeightTraining". */
	sport: string;
	name: string;
	durationSeconds: number;
	elapsedSeconds: number | null;
	distanceKm: number | null;
	avgHeartRate: number | null;
	maxHeartRate: number | null;
	trainingLoad: number | null;
	kgLifted: number | null;
	description: string | null;
	tags: string[];
	source: CrossTrainingSource;
	sourceActivityId: string;
}

export type CrossTrainingSessionUpsertStatus =
	| "imported"
	| "updated"
	| "skipped";

interface SessionRow {
	id: string;
	user_id: string;
	date: string;
	start_time: string | null;
	sport: string;
	name: string;
	duration_seconds: number;
	elapsed_seconds: number | null;
	distance_meters: number | null;
	avg_heart_rate: number | null;
	max_heart_rate: number | null;
	training_load: number | null;
	kg_lifted: number | null;
	description: string | null;
	tags: string;
	source: string;
	source_activity_id: string;
	created_at: string;
}

const SELECT_COLUMNS = `
  id, user_id, date, start_time, sport, name, duration_seconds,
  elapsed_seconds, distance_meters, avg_heart_rate, max_heart_rate,
  training_load, kg_lifted, description, tags, source, source_activity_id,
  created_at
`;

const startMinute = (row: string) =>
	`(substr(${row}.start_time, 1, 2) * 60 + substr(${row}.start_time, 4, 2))`;
/** From start to end, pauses included, where the source tells. */
const spanMinutes = (row: string) =>
	`(max(${row}.duration_seconds, coalesce(${row}.elapsed_seconds, 0)) / 60.0)`;

const MAX_START_DIFFERENCE_MINUTES = 5;

/**
 * Leaves out an Apple Health session that intervals.icu has too: on the same
 * day, started within five minutes, and overlapping for at least half of the
 * longer one. The overlap keeps a short warm-up apart from the workout right
 * after it. The sport does not count, because services name it differently and
 * nobody does two workouts at once.
 */
const SHOWN = `NOT (source = 'apple-health' AND EXISTS (
  SELECT 1 FROM cross_training_sessions AS icu
   WHERE icu.user_id = session.user_id
     AND icu.date = session.date
     AND icu.source = 'intervals-icu'
     AND abs(${startMinute("icu")} - ${startMinute("session")})
         <= ${MAX_START_DIFFERENCE_MINUTES}
     AND 2 * (
           min(${startMinute("icu")} + ${spanMinutes("icu")},
               ${startMinute("session")} + ${spanMinutes("session")})
           - max(${startMinute("icu")}, ${startMinute("session")})
         ) >= max(${spanMinutes("icu")}, ${spanMinutes("session")})
))`;

function parseTags(raw: string | null): string[] {
	if (!raw) return [];
	try {
		const parsed: unknown = JSON.parse(raw);
		return Array.isArray(parsed)
			? parsed.filter((tag): tag is string => typeof tag === "string")
			: [];
	} catch {
		return [];
	}
}

function rowToSession(row: SessionRow): CrossTrainingSession {
	return {
		id: row.id,
		date: row.date,
		startTime: row.start_time,
		sport: row.sport,
		name: row.name,
		durationSeconds: row.duration_seconds,
		elapsedSeconds: row.elapsed_seconds,
		distanceKm:
			row.distance_meters != null
				? Math.round((row.distance_meters / 1000) * 10) / 10
				: null,
		avgHeartRate: row.avg_heart_rate,
		maxHeartRate: row.max_heart_rate,
		trainingLoad: row.training_load,
		kgLifted: row.kg_lifted,
		description: row.description,
		tags: parseTags(row.tags),
		source: row.source,
		createdAt: row.created_at,
	};
}

/** Fields that make two imports of one session the same session. */
function sameSession(
	row: SessionRow,
	input: CrossTrainingSessionInput,
): boolean {
	return (
		row.date === input.date &&
		row.start_time === input.startTime &&
		row.sport === input.sport &&
		row.name === input.name &&
		row.duration_seconds === input.durationSeconds &&
		row.elapsed_seconds === input.elapsedSeconds &&
		row.distance_meters ===
			(input.distanceKm != null ? input.distanceKm * 1000 : null) &&
		row.avg_heart_rate === input.avgHeartRate &&
		row.max_heart_rate === input.maxHeartRate &&
		row.training_load === input.trainingLoad &&
		row.kg_lifted === input.kgLifted &&
		row.description === input.description &&
		row.tags === JSON.stringify(input.tags)
	);
}

export function createCrossTrainingSessionRepo(database: Database) {
	const findBySourceStmt = database.prepare<
		SessionRow,
		[string, string, string]
	>(
		`SELECT ${SELECT_COLUMNS} FROM cross_training_sessions
     WHERE user_id = ? AND source = ? AND source_activity_id = ?`,
	);

	const insertStmt = database.prepare(
		`INSERT INTO cross_training_sessions
       (id, user_id, date, start_time, sport, name, duration_seconds,
        elapsed_seconds, distance_meters, avg_heart_rate, max_heart_rate,
        training_load, kg_lifted, description, tags, source, source_activity_id)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(user_id, source, source_activity_id) DO UPDATE SET
       date = excluded.date,
       start_time = excluded.start_time,
       sport = excluded.sport,
       name = excluded.name,
       duration_seconds = excluded.duration_seconds,
       elapsed_seconds = excluded.elapsed_seconds,
       distance_meters = excluded.distance_meters,
       avg_heart_rate = excluded.avg_heart_rate,
       max_heart_rate = excluded.max_heart_rate,
       training_load = excluded.training_load,
       kg_lifted = excluded.kg_lifted,
       description = excluded.description,
       tags = excluded.tags`,
	);

	const listStmt = database.prepare<SessionRow, [string, number]>(
		`SELECT ${SELECT_COLUMNS} FROM cross_training_sessions AS session
     WHERE user_id = ? AND ${SHOWN}
     ORDER BY date DESC, start_time DESC, created_at DESC
     LIMIT ?`,
	);

	const recentStmt = database.prepare<SessionRow, [string, string, number]>(
		`SELECT ${SELECT_COLUMNS} FROM cross_training_sessions AS session
     WHERE user_id = ? AND date >= ? AND ${SHOWN}
     ORDER BY date DESC, start_time DESC, created_at DESC
     LIMIT ?`,
	);

	const listInRangeStmt = database.prepare<
		SessionRow,
		[string, string, string]
	>(
		`SELECT ${SELECT_COLUMNS} FROM cross_training_sessions AS session
     WHERE user_id = ? AND date >= ? AND date <= ? AND ${SHOWN}
     ORDER BY date DESC, start_time DESC, created_at DESC`,
	);

	const loadByDateStmt = database.prepare<
		{ date: string; training_load: number | null },
		[string, string, string]
	>(
		`SELECT date, training_load FROM cross_training_sessions AS session
     WHERE user_id = ? AND date >= ? AND date <= ? AND ${SHOWN}`,
	);

	const deleteStmt = database.prepare(
		`DELETE FROM cross_training_sessions
     WHERE user_id = ? AND source = ? AND source_activity_id = ?`,
	);

	const anyFromStmt = database.prepare(
		`SELECT 1 FROM cross_training_sessions
     WHERE user_id = ? AND source = ? LIMIT 1`,
	);

	return {
		/** True when this source activity is already stored for the user. */
		exists(userId: string, source: string, sourceActivityId: string): boolean {
			return findBySourceStmt.get(userId, source, sourceActivityId) != null;
		},

		/** Insert or refresh one session. Unchanged rows are left alone. */
		upsert(input: CrossTrainingSessionInput): CrossTrainingSessionUpsertStatus {
			const existing = findBySourceStmt.get(
				input.userId,
				input.source,
				input.sourceActivityId,
			);
			if (existing && sameSession(existing, input)) return "skipped";

			insertStmt.run(
				crypto.randomUUID(),
				input.userId,
				input.date,
				input.startTime,
				input.sport,
				input.name,
				input.durationSeconds,
				input.elapsedSeconds,
				input.distanceKm != null ? input.distanceKm * 1000 : null,
				input.avgHeartRate,
				input.maxHeartRate,
				input.trainingLoad,
				input.kgLifted,
				input.description,
				JSON.stringify(input.tags),
				input.source,
				input.sourceActivityId,
			);
			return existing ? "updated" : "imported";
		},

		/** Remove a session that is gone at its source. */
		delete(
			userId: string,
			source: CrossTrainingSource,
			sourceActivityId: string,
		): void {
			deleteStmt.run(userId, source, sourceActivityId);
		},

		/** Whether this source ever delivered a session for the user. */
		hasAnyFrom(userId: string, source: CrossTrainingSource): boolean {
			return anyFromStmt.get(userId, source) != null;
		},

		/** The athlete's sessions, newest first. */
		list(userId: string, limit = 200): CrossTrainingSession[] {
			return listStmt.all(userId, limit).map(rowToSession);
		},

		/** Sessions on or after `sinceDate` (YYYY-MM-DD), newest first. */
		recent(
			userId: string,
			sinceDate: string,
			limit = 50,
		): CrossTrainingSession[] {
			return recentStmt.all(userId, sinceDate, limit).map(rowToSession);
		},

		/** Sessions in an inclusive local-date window, newest first. */
		listInRange(
			userId: string,
			startDate: string,
			endDate: string,
		): CrossTrainingSession[] {
			return listInRangeStmt.all(userId, startDate, endDate).map(rowToSession);
		},

		/** Per-day training load rows for a date window, for load modelling. */
		loadByDate(
			userId: string,
			startDate: string,
			endDate: string,
		): { date: string; trainingLoad: number | null }[] {
			return loadByDateStmt
				.all(userId, startDate, endDate)
				.map((row) => ({ date: row.date, trainingLoad: row.training_load }));
		},
	};
}

export type CrossTrainingSessionRepo = ReturnType<
	typeof createCrossTrainingSessionRepo
>;

export const crossTrainingSessionRepo = createCrossTrainingSessionRepo(db);
