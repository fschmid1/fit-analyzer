import type { Database } from "bun:sqlite";
import { db } from "../db.js";
import {
	APPLE_HEALTH_SOURCE,
	type DatedHealthDay,
	type HealthDay,
	hasReadinessData,
	isEmptyHealthDay,
	mergeHealthDays,
} from "./healthDay.js";

/**
 * Health data per athlete and calendar day, as the iOS app uploads it from
 * Apple Health. The table also holds the rows of the sources that came before
 * it, which nothing reads any more (ADR-0013).
 */

export function createHealthHistoryRepo(database: Database) {
	const rangeStmt = database.prepare<
		{ date: string; data: string },
		[string, string, string]
	>(
		`SELECT date, data FROM health_daily_history
		  WHERE user_id = ? AND source = '${APPLE_HEALTH_SOURCE}'
		    AND date >= ? AND date <= ?
		  ORDER BY date ASC`,
	);
	const upsertStmt = database.prepare(
		`INSERT INTO health_daily_history (user_id, source, date, data, updated_at)
		 VALUES (?, '${APPLE_HEALTH_SOURCE}', ?, ?, ?)
		 ON CONFLICT(user_id, source, date) DO UPDATE SET
		   data = excluded.data,
		   updated_at = excluded.updated_at`,
	);
	const deleteStmt = database.prepare(
		`DELETE FROM health_daily_history
		  WHERE user_id = ? AND source = '${APPLE_HEALTH_SOURCE}' AND date = ?`,
	);
	const newestWeightStmt = database.prepare<
		{ date: string; weightKg: number },
		[string, string]
	>(
		`SELECT date, json_extract(data, '$.weightKg') AS weightKg
		   FROM health_daily_history
		  WHERE user_id = ? AND source = '${APPLE_HEALTH_SOURCE}' AND date <= ?
		    AND json_extract(data, '$.weightKg') IS NOT NULL
		  ORDER BY date DESC LIMIT 1`,
	);
	const lastSyncStmt = database.prepare<{ at: string | null }, [string]>(
		"SELECT apple_health_last_sync_at AS at FROM user_settings WHERE user_id = ?",
	);
	const setLastSyncStmt = database.prepare(
		`INSERT INTO user_settings (user_id, apple_health_last_sync_at) VALUES (?, ?)
		 ON CONFLICT(user_id) DO UPDATE SET
		   apple_health_last_sync_at = excluded.apple_health_last_sync_at`,
	);

	/** The days in an inclusive date range, oldest first. */
	const range = (
		userId: string,
		startDate: string,
		endDate: string,
	): DatedHealthDay[] =>
		rangeStmt.all(userId, startDate, endDate).map((row) => ({
			...(JSON.parse(row.data) as HealthDay),
			date: row.date,
		}));

	return {
		range,

		/**
		 * Add a day's values to what is stored for it, without the `cleared`
		 * ones. A day that has nothing left goes.
		 */
		merge(
			userId: string,
			date: string,
			day: HealthDay,
			cleared: readonly (keyof HealthDay)[],
			now: Date,
		): void {
			if (isEmptyHealthDay(day) && cleared.length === 0) return;
			const [stored] = rangeStmt.all(userId, date, date);
			const merged = stored
				? mergeHealthDays(JSON.parse(stored.data) as HealthDay, day, cleared)
				: day;
			if (isEmptyHealthDay(merged)) {
				if (stored) deleteStmt.run(userId, date);
				return;
			}
			const data = JSON.stringify(merged);
			if (data === stored?.data) return;
			upsertStmt.run(userId, date, data, now.toISOString());
		},

		/** The newest day, up to `maxDate`, that says something about recovery. */
		newestReadinessDate(userId: string, maxDate = "9999-12-31"): string | null {
			const rows = rangeStmt.all(userId, "0000-01-01", maxDate);
			return (
				rows.findLast((row) =>
					hasReadinessData(JSON.parse(row.data) as HealthDay),
				)?.date ?? null
			);
		},

		/** The newest weight up to `maxDate`, however old. */
		newestWeight(
			userId: string,
			maxDate: string,
		): { date: string; weightKg: number } | null {
			return newestWeightStmt.get(userId, maxDate);
		},

		/** When the app last uploaded, or null before the first time. */
		lastSyncAt(userId: string): string | null {
			return lastSyncStmt.get(userId)?.at ?? null;
		},

		markSynced(userId: string, now: Date): void {
			setLastSyncStmt.run(userId, now.toISOString());
		},
	};
}

export type HealthHistoryRepo = ReturnType<typeof createHealthHistoryRepo>;

export const healthHistoryRepo = createHealthHistoryRepo(db);
