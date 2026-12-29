import type { IgpsportStatus } from "@fit-analyzer/shared";
import { db } from "../db.js";

/**
 * iGPSPORT connection: the athlete's sign-in, the mirror's bookkeeping, and
 * which iGPSPORT workout each intervals.icu event was written to.
 *
 * iGPSPORT offers no API keys and its tokens expire within days, so an
 * unattended mirror needs the password itself. It never leaves the server
 * except to sign in to iGPSPORT.
 */

export interface IgpsportConnectionRow {
	user_id: string;
	username: string;
	password: string;
	credentials_valid: number;
	last_sync_at: string | null;
	last_error: string | null;
	failures: number;
	next_attempt_at: number;
}

export interface IgpsportWorkoutLink {
	eventId: number;
	workoutId: number;
	contentHash: string;
}

export function getIgpsportConnection(
	userId: string,
): IgpsportConnectionRow | null {
	return (
		db
			.prepare<IgpsportConnectionRow, [string]>(
				`SELECT user_id, username, password, credentials_valid, last_sync_at,
				        last_error, failures, next_attempt_at
				   FROM igpsport_connections WHERE user_id = ?`,
			)
			.get(userId) ?? null
	);
}

export function getIgpsportStatus(userId: string): IgpsportStatus {
	const row = getIgpsportConnection(userId);
	return {
		connected: row !== null,
		username: row?.username ?? null,
		credentialsValid: row ? row.credentials_valid === 1 : null,
		lastSyncAt: row?.last_sync_at ?? null,
		lastError: row?.last_error ?? null,
	};
}

/** Store a sign-in that just worked. */
export function saveIgpsportConnection(
	userId: string,
	username: string,
	password: string,
): void {
	db.transaction(() => {
		// Links survive a disconnect so reconnecting does not upload twins, but
		// they mean nothing in another account's library.
		db.prepare(
			"DELETE FROM igpsport_workouts WHERE user_id = ? AND username <> ?",
		).run(userId, username);
		db.prepare(
			`INSERT INTO igpsport_connections (user_id, username, password)
			 VALUES (?, ?, ?)
			 ON CONFLICT(user_id) DO UPDATE SET
			   username = excluded.username, password = excluded.password,
			   credentials_valid = 1, last_error = NULL, failures = 0,
			   next_attempt_at = 0`,
		).run(userId, username, password);
	})();
}

/** Forget the sign-in. Workouts already on iGPSPORT stay there. */
export function deleteIgpsportConnection(userId: string): void {
	db.prepare("DELETE FROM igpsport_connections WHERE user_id = ?").run(userId);
}

/** Users whose mirror may run now: working sign-in, not backing off. */
export function listDueIgpsportUsers(nowMs: number): string[] {
	return db
		.prepare<{ user_id: string }, [number]>(
			`SELECT g.user_id FROM igpsport_connections g
			   JOIN intervals_icu_connections i ON i.user_id = g.user_id
			  WHERE g.credentials_valid = 1 AND g.next_attempt_at <= ?
			    AND i.key_valid IS NOT 0`,
		)
		.all(nowMs)
		.map((row) => row.user_id);
}

export function markIgpsportSyncSuccess(userId: string): void {
	db.prepare(
		`UPDATE igpsport_connections
		    SET last_sync_at = datetime('now'), last_error = NULL,
		        credentials_valid = 1, failures = 0, next_attempt_at = 0
		  WHERE user_id = ?`,
	).run(userId);
}

export function markIgpsportSyncFailure(
	userId: string,
	error: string,
	options: { credentialsRejected: boolean; nextAttemptAt: number },
): void {
	db.prepare(
		`UPDATE igpsport_connections
		    SET last_error = ?, failures = failures + 1, next_attempt_at = ?,
		        credentials_valid = CASE WHEN ? THEN 0 ELSE credentials_valid END
		  WHERE user_id = ?`,
	).run(
		error,
		options.nextAttemptAt,
		options.credentialsRejected ? 1 : 0,
		userId,
	);
}

export function getIgpsportWorkoutLinks(userId: string): IgpsportWorkoutLink[] {
	return db
		.prepare<IgpsportWorkoutLink, [string]>(
			`SELECT event_id AS eventId, workout_id AS workoutId,
			        content_hash AS contentHash
			   FROM igpsport_workouts WHERE user_id = ?`,
		)
		.all(userId);
}

export function saveIgpsportWorkoutLink(
	userId: string,
	username: string,
	link: IgpsportWorkoutLink,
): void {
	db.prepare(
		`INSERT INTO igpsport_workouts (user_id, event_id, username, workout_id, content_hash)
		 VALUES (?, ?, ?, ?, ?)
		 ON CONFLICT(user_id, event_id) DO UPDATE SET
		   username = excluded.username, workout_id = excluded.workout_id,
		   content_hash = excluded.content_hash`,
	).run(userId, link.eventId, username, link.workoutId, link.contentHash);
}

export function deleteIgpsportWorkoutLink(
	userId: string,
	eventId: number,
): void {
	db.prepare(
		"DELETE FROM igpsport_workouts WHERE user_id = ? AND event_id = ?",
	).run(userId, eventId);
}
