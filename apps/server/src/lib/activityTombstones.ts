import type { Database } from "bun:sqlite";
import {
	RECORDED_SPAN_COLUMNS,
	sameRideStartDelta,
	type RecordedSpan,
} from "./sameRide.js";

/** Providers whose activity ids are stored on the ride, one column each. */
export const PROVIDER_ID_COLUMNS = {
	strava: "strava_activity_id",
	wahoo: "wahoo_activity_id",
	"intervals-icu": "intervals_icu_activity_id",
} as const;

export type ProviderSource = keyof typeof PROVIDER_ID_COLUMNS;

/**
 * Rides the athlete deleted here. The provider still lists them, so without
 * this record the next poll, webhook or sync would import them again. The
 * recorded span also catches a provider that delivers the ride only later.
 */
export const ACTIVITY_TOMBSTONE_SCHEMA = `
  CREATE TABLE IF NOT EXISTS activity_tombstones (
    user_id            TEXT NOT NULL,
    source             TEXT NOT NULL,
    source_activity_id TEXT NOT NULL,
    deleted_at         TEXT NOT NULL DEFAULT (datetime('now')),
    started_at         TEXT,
    ended_at           TEXT,
    duration           REAL,
    PRIMARY KEY (user_id, source, source_activity_id)
  )
`;

/** Columns that tombstone tables from before the span was stored lack. */
export const ACTIVITY_TOMBSTONE_SPAN_COLUMNS = [
	"started_at TEXT",
	"ended_at TEXT",
	"duration REAL",
];

interface Tombstone extends RecordedSpan {
	source: ProviderSource | "fit-upload";
	sourceActivityId: string;
}

function bury(
	db: Database,
	userId: string,
	source: Tombstone["source"],
	sourceActivityId: string,
	span: RecordedSpan,
): void {
	db.prepare(
		`INSERT OR IGNORE INTO activity_tombstones
		   (user_id, source, source_activity_id, started_at, ended_at, duration)
		 VALUES (?, ?, ?, ?, ?, ?)`,
	).run(
		userId,
		source,
		sourceActivityId,
		span.startedAt,
		span.endedAt,
		span.duration,
	);
}

/** The tombstones of rides that are the same ride as this recording. */
function sameRideTombstones(
	db: Database,
	userId: string,
	span: RecordedSpan,
): Tombstone[] {
	return db
		.prepare<Tombstone, [string]>(
			`SELECT source, source_activity_id AS sourceActivityId,
			        started_at AS startedAt, ended_at AS endedAt, duration
			   FROM activity_tombstones
			  WHERE user_id = ? AND started_at IS NOT NULL`,
		)
		.all(userId)
		.filter((tombstone) => sameRideStartDelta(tombstone, span) !== null);
}

/**
 * Delete a ride and remember every provider id it carried: one row can hold
 * several, because same-ride matching stamps them. A ride without any is
 * remembered by its own id. False when no such ride.
 */
export function deleteActivity(
	db: Database,
	userId: string,
	activityId: string,
): boolean {
	return db.transaction(() => {
		const row = db
			.prepare(`SELECT ${Object.values(PROVIDER_ID_COLUMNS).join(", ")},
				        ${RECORDED_SPAN_COLUMNS}
				   FROM activities WHERE id = ? AND user_id = ?`)
			.get(activityId, userId) as
			| (RecordedSpan & Record<string, string | null>)
			| null;
		if (!row) return false;

		let hasProviderId = false;
		for (const [source, column] of Object.entries(PROVIDER_ID_COLUMNS)) {
			const providerId = row[column];
			if (!providerId) continue;
			hasProviderId = true;
			bury(db, userId, source as ProviderSource, providerId, row);
		}
		if (!hasProviderId) bury(db, userId, "fit-upload", activityId, row);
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

/**
 * True when the athlete deleted this ride before this provider delivered it.
 * The provider's id is then remembered too, so the next poll skips the ride
 * without downloading it. A deleted ride that already had an id from this
 * provider does not count: a new id there is a new activity.
 */
export function isSameRideDeleted(
	db: Database,
	source: ProviderSource,
	sourceActivityId: string,
	userId: string,
	span: RecordedSpan,
): boolean {
	const deleted = sameRideTombstones(db, userId, span);
	if (deleted.length === 0 || deleted.some((t) => t.source === source)) {
		return false;
	}
	bury(db, userId, source, sourceActivityId, span);
	return true;
}

/**
 * Forget that a ride was deleted, because a FIT upload restored it as
 * `activityId`. The restored row takes over the provider ids, so those
 * providers recognise it instead of importing it a second time.
 */
export function restoreDeletedRide(
	db: Database,
	userId: string,
	activityId: string,
	span: RecordedSpan,
): void {
	for (const { source, sourceActivityId } of sameRideTombstones(
		db,
		userId,
		span,
	)) {
		if (source !== "fit-upload") {
			const column = PROVIDER_ID_COLUMNS[source];
			// A second id from one provider has no room here: it stays deleted.
			const linked = db
				.prepare(
					`UPDATE OR IGNORE activities SET ${column} = ?
					  WHERE id = ? AND ${column} IS NULL`,
				)
				.run(sourceActivityId, activityId);
			if (linked.changes === 0) continue;
		}
		db.prepare(
			`DELETE FROM activity_tombstones
			  WHERE user_id = ? AND source = ? AND source_activity_id = ?`,
		).run(userId, source, sourceActivityId);
	}
}
