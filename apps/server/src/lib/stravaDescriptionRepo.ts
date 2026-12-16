import type { Database } from "bun:sqlite";
import { db } from "../db.js";
import { STRAVA_DESCRIPTION_SCHEMA } from "./stravaDescriptionSchema.js";

/**
 * Sync state for the managed description on one Strava activity.
 *
 * Keyed by `(user_id, strava_activity_id)` rather than the local activity id:
 * the importer deletes and re-inserts the activity row on every re-import, so
 * the local id is not stable. The Strava id is. The separate table also keeps
 * the activity payload small and makes the state inspectable on its own.
 */

/** The three fields every write to the sync table needs. */
export interface StravaDescriptionKey {
	userId: string;
	stravaActivityId: string;
	activityId: string;
}

export type StravaDescriptionStatus =
	| "pending"
	| "published"
	| "skipped"
	| "error";

export interface StravaDescriptionSyncRow {
	userId: string;
	stravaActivityId: string;
	activityId: string;
	status: StravaDescriptionStatus;
	renderedText: string | null;
	publishedText: string | null;
	renderedHash: string | null;
	error: string | null;
	publishedAt: string | null;
	updatedAt: string;
}

interface DbRow {
	user_id: string;
	strava_activity_id: string;
	activity_id: string;
	status: StravaDescriptionStatus;
	rendered_text: string | null;
	published_text: string | null;
	rendered_hash: string | null;
	error: string | null;
	published_at: string | null;
	updated_at: string;
}

function toRow(row: DbRow): StravaDescriptionSyncRow {
	return {
		userId: row.user_id,
		stravaActivityId: row.strava_activity_id,
		activityId: row.activity_id,
		status: row.status,
		renderedText: row.rendered_text,
		publishedText: row.published_text,
		renderedHash: row.rendered_hash,
		error: row.error,
		publishedAt: row.published_at,
		updatedAt: row.updated_at,
	};
}

export type StravaDescriptionRepo = ReturnType<
	typeof createStravaDescriptionRepo
>;

export function createStravaDescriptionRepo(database: Database) {
	database.exec(STRAVA_DESCRIPTION_SCHEMA);

	const getStmt = database.prepare<DbRow, [string, string]>(
		`SELECT user_id, strava_activity_id, activity_id, status, rendered_text,
		        published_text, rendered_hash, error, published_at,
		        updated_at
		   FROM strava_description_sync
		  WHERE user_id = ? AND strava_activity_id = ?`,
	);

	const upsertStmt = database.prepare(
		`INSERT INTO strava_description_sync
		   (user_id, strava_activity_id, activity_id, status, rendered_text,
		    published_text, rendered_hash, error, published_at,
		    updated_at)
		 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))
		 ON CONFLICT(user_id, strava_activity_id) DO UPDATE SET
		   activity_id    = excluded.activity_id,
		   status         = excluded.status,
		   rendered_text  = excluded.rendered_text,
		   published_text = excluded.published_text,
		   rendered_hash  = excluded.rendered_hash,
		   error          = excluded.error,
		   published_at   = excluded.published_at,
		   updated_at     = excluded.updated_at`,
	);

	const listPendingStmt = database.prepare<
		{
			user_id: string;
			strava_activity_id: string;
			activity_id: string;
		},
		[]
	>(
		`SELECT user_id, strava_activity_id, activity_id
		   FROM strava_description_sync
		  WHERE status = 'pending'
		  ORDER BY updated_at`,
	);

	const clearPublishedStmt = database.prepare(
		`UPDATE strava_description_sync
		    SET status = ?, error = ?, published_text = NULL, published_at = NULL,
		        updated_at = datetime('now')
		  WHERE user_id = ? AND strava_activity_id = ?`,
	);

	return {
		get(
			userId: string,
			stravaActivityId: string,
		): StravaDescriptionSyncRow | null {
			const row = getStmt.get(userId, stravaActivityId);
			return row ? toRow(row) : null;
		},

		/**
		 * Mark a render as waiting to be published. The previously published
		 * block is kept: a later publish needs it to find and replace its own
		 * text in the remote description.
		 */
		markPending(
			input: StravaDescriptionKey & {
				renderedText: string;
				renderedHash: string;
			},
		): void {
			const previous = getStmt.get(input.userId, input.stravaActivityId);
			upsertStmt.run(
				input.userId,
				input.stravaActivityId,
				input.activityId,
				"pending",
				input.renderedText,
				previous?.published_text ?? null,
				input.renderedHash,
				null,
				previous?.published_at ?? null,
			);
		},

		markPublished(
			input: StravaDescriptionKey & {
				renderedText: string;
				publishedText: string;
				renderedHash: string;
			},
		): void {
			upsertStmt.run(
				input.userId,
				input.stravaActivityId,
				input.activityId,
				"published",
				input.renderedText,
				input.publishedText,
				input.renderedHash,
				null,
				new Date().toISOString(),
			);
		},

		/** Record why we deliberately did not write (edited block, no scope, …). */
		markSkipped(
			input: StravaDescriptionKey & {
				reason: string;
				renderedText?: string | null;
				renderedHash?: string | null;
				clearPublished?: boolean;
			},
		): void {
			if (input.clearPublished) {
				clearPublishedStmt.run(
					"skipped",
					input.reason,
					input.userId,
					input.stravaActivityId,
				);
				return;
			}
			const previous = getStmt.get(input.userId, input.stravaActivityId);
			upsertStmt.run(
				input.userId,
				input.stravaActivityId,
				input.activityId,
				"skipped",
				input.renderedText ?? previous?.rendered_text ?? null,
				previous?.published_text ?? null,
				input.renderedHash ?? previous?.rendered_hash ?? null,
				input.reason,
				previous?.published_at ?? null,
			);
		},

		/** Record a failed publish; the queue may retry it. */
		markError(
			input: StravaDescriptionKey & {
				error: string;
				renderedText?: string | null;
				renderedHash?: string | null;
			},
		): void {
			const previous = getStmt.get(input.userId, input.stravaActivityId);
			upsertStmt.run(
				input.userId,
				input.stravaActivityId,
				input.activityId,
				"error",
				input.renderedText ?? previous?.rendered_text ?? null,
				previous?.published_text ?? null,
				input.renderedHash ?? previous?.rendered_hash ?? null,
				input.error,
				previous?.published_at ?? null,
			);
		},

		/** Rows left pending by a restart, for the startup sweep. */
		listPending(): StravaDescriptionKey[] {
			return listPendingStmt.all().map((row) => ({
				userId: row.user_id,
				stravaActivityId: row.strava_activity_id,
				activityId: row.activity_id,
			}));
		},

		/** Drop every pending publish for a user, e.g. when they turn auto off. */
		clearPendingForUser(userId: string, reason = "disabled"): number {
			const result = database
				.prepare(
					`UPDATE strava_description_sync
					    SET status = 'skipped', error = ?, updated_at = datetime('now')
					  WHERE user_id = ? AND status = 'pending'`,
				)
				.run(reason, userId);
			return Number(result.changes);
		},
	};
}

export const stravaDescriptionRepo = createStravaDescriptionRepo(db);
