import type { Database } from "bun:sqlite";

/** Providers whose activity ids are stored on the ride, one column each. */
export const PROVIDER_ID_COLUMNS = {
	strava: "strava_activity_id",
	wahoo: "wahoo_activity_id",
	"intervals-icu": "intervals_icu_activity_id",
} as const;

export type ProviderSource = keyof typeof PROVIDER_ID_COLUMNS;

/**
 * Provider rides the athlete deleted here. The provider still lists them, so
 * without this record the next poll, webhook or sync would import them again.
 */
export const ACTIVITY_TOMBSTONE_SCHEMA = `
  CREATE TABLE IF NOT EXISTS activity_tombstones (
    user_id            TEXT NOT NULL,
    source             TEXT NOT NULL,
    source_activity_id TEXT NOT NULL,
    deleted_at         TEXT NOT NULL DEFAULT (datetime('now')),
    PRIMARY KEY (user_id, source, source_activity_id)
  )
`;

/**
 * Delete a ride and remember every provider id it carried: one row can hold
 * several, because same-ride matching stamps them. False when no such ride.
 */
export function deleteActivity(
	db: Database,
	userId: string,
	activityId: string,
): boolean {
	return db.transaction(() => {
		const row = db
			.prepare(`SELECT ${Object.values(PROVIDER_ID_COLUMNS).join(", ")}
				   FROM activities WHERE id = ? AND user_id = ?`)
			.get(activityId, userId) as Record<string, string | null> | null;
		if (!row) return false;

		const bury = db.prepare(
			`INSERT OR IGNORE INTO activity_tombstones
			   (user_id, source, source_activity_id) VALUES (?, ?, ?)`,
		);
		for (const [source, column] of Object.entries(PROVIDER_ID_COLUMNS)) {
			const providerId = row[column];
			if (providerId) bury.run(userId, source, providerId);
		}
		db.prepare("DELETE FROM activities WHERE id = ?").run(activityId);
		return true;
	})();
}

/** True when the athlete deleted this provider ride. */
export function isActivityDeleted(
	db: Database,
	source: ProviderSource,
	sourceActivityId: string,
	userId: string,
): boolean {
	return (
		db
			.prepare(
				`SELECT 1 FROM activity_tombstones
				  WHERE user_id = ? AND source = ? AND source_activity_id = ?`,
			)
			.get(userId, source, sourceActivityId) != null
	);
}
