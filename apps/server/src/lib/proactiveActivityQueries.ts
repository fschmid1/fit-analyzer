import type { ActivitySummary, StoredRecord } from "@fit-analyzer/shared";
import type { Database } from "bun:sqlite";

/**
 * Activity queries shared by proactive paths. Lazy db import keeps the pure
 * matching helpers importable without opening the database singleton.
 */

export async function resolveActivityIdByRideKey(
	userId: string,
	rideKey: string,
): Promise<string | null> {
	const { db } = await import("../db.js");
	const row = db
		.prepare(
			`SELECT id FROM activities
			  WHERE user_id = ? AND ride_ref = ?
			  ORDER BY created_at DESC LIMIT 1`,
		)
		.get(userId, rideKey) as { id: string } | undefined;
	return row?.id ?? null;
}

/** Batch lookup so a check-in list resolves all ride links in one query. */
export async function resolveActivityIdsByRideKeys(
	userId: string,
	rideKeys: readonly string[],
): Promise<Map<string, string>> {
	const result = new Map<string, string>();
	const unique = Array.from(new Set(rideKeys));
	if (unique.length === 0) return result;
	const { db } = await import("../db.js");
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
	const { db } = await import("../db.js");
	const row = db
		.prepare("SELECT ride_ref FROM activities WHERE id = ? AND user_id = ?")
		.get(activityId, userId) as { ride_ref: string | null } | undefined;
	return row?.ride_ref ?? null;
}

export interface ActivityForProactiveMatching {
	id: string;
	summary: ActivitySummary;
	records: StoredRecord[];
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
