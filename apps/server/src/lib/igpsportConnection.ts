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

/** What a create was about to upload, to recognise it if the reply is lost. */
export interface IgpsportPendingCreate {
	title: string;
	totalTime: number;
	contentHash: string;
	/** Workouts already in the library then, so certainly not this one. */
	knownIds: number[];
}

/** An event whose last write to iGPSPORT failed or has an unknown outcome. */
export interface IgpsportAttempt {
	eventId: number;
	contentHash: string;
	failures: number;
	nextAttemptAt: number;
	pendingCreate: IgpsportPendingCreate | null;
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
		lastError: row ? (row.last_error ?? getAttemptErrors(userId)) : null,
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
		// they mean nothing in another account's library. An email in
		// another case is taken to be the same account.
		for (const table of ["igpsport_workouts", "igpsport_attempts"]) {
			db.prepare(
				`DELETE FROM ${table}
				  WHERE user_id = ? AND username <> ? COLLATE NOCASE`,
			).run(userId, username);
		}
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

/** The pass itself worked; it only counts as a sync if no workout is failing. */
export function markIgpsportSyncSuccess(userId: string): void {
	const clean = getAttemptErrors(userId) === null;
	db.prepare(
		`UPDATE igpsport_connections
		    SET last_sync_at = CASE WHEN ? THEN datetime('now') ELSE last_sync_at END,
		        last_error = NULL, credentials_valid = 1, failures = 0,
		        next_attempt_at = 0
		  WHERE user_id = ?`,
	).run(clean ? 1 : 0, userId);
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

/** Link an event to its workout, which settles any open attempt. */
export function saveIgpsportWorkoutLink(
	userId: string,
	username: string,
	link: IgpsportWorkoutLink,
): void {
	db.transaction(() => {
		db.prepare(
			`INSERT INTO igpsport_workouts (user_id, event_id, username, workout_id, content_hash)
			 VALUES (?, ?, ?, ?, ?)
			 ON CONFLICT(user_id, event_id) DO UPDATE SET
			   username = excluded.username, workout_id = excluded.workout_id,
			   content_hash = excluded.content_hash`,
		).run(userId, link.eventId, username, link.workoutId, link.contentHash);
		deleteAttempt(userId, link.eventId);
	})();
}

/** Forget everything about an event that has nothing left on iGPSPORT. */
export function forgetIgpsportEvent(userId: string, eventId: number): void {
	db.transaction(() => {
		db.prepare(
			"DELETE FROM igpsport_workouts WHERE user_id = ? AND event_id = ?",
		).run(userId, eventId);
		deleteAttempt(userId, eventId);
	})();
}

function deleteAttempt(userId: string, eventId: number): void {
	db.prepare(
		"DELETE FROM igpsport_attempts WHERE user_id = ? AND event_id = ?",
	).run(userId, eventId);
}

function getAttemptErrors(userId: string): string | null {
	const errors = db
		.prepare<{ last_error: string }, [string]>(
			`SELECT last_error FROM igpsport_attempts
			  WHERE user_id = ? AND last_error IS NOT NULL ORDER BY event_id`,
		)
		.all(userId)
		.map((row) => row.last_error);
	return errors.length > 0 ? errors.join(" | ") : null;
}

export function getIgpsportAttempts(userId: string): IgpsportAttempt[] {
	return db
		.prepare<
			Omit<IgpsportAttempt, "pendingCreate"> & { pendingCreate: string | null },
			[string]
		>(
			`SELECT event_id AS eventId, content_hash AS contentHash, failures,
			        next_attempt_at AS nextAttemptAt, pending_create AS pendingCreate
			   FROM igpsport_attempts WHERE user_id = ?`,
		)
		.all(userId)
		.map((row) => ({
			...row,
			pendingCreate: row.pendingCreate ? JSON.parse(row.pendingCreate) : null,
		}));
}

/** Journal a create before it is sent. */
export function saveIgpsportPendingCreate(
	userId: string,
	username: string,
	eventId: number,
	pending: IgpsportPendingCreate,
): void {
	db.prepare(
		`INSERT INTO igpsport_attempts (user_id, event_id, username, content_hash, pending_create)
		 VALUES (?, ?, ?, ?, ?)
		 ON CONFLICT(user_id, event_id) DO UPDATE SET
		   pending_create = excluded.pending_create`,
	).run(
		userId,
		eventId,
		username,
		pending.contentHash,
		JSON.stringify(pending),
	);
}

/** Record a failed write. A refusal created nothing, so it ends the journal. */
export function saveIgpsportAttemptFailure(
	userId: string,
	username: string,
	attempt: Omit<IgpsportAttempt, "pendingCreate"> & {
		error: string;
		refused: boolean;
	},
): void {
	db.prepare(
		`INSERT INTO igpsport_attempts
		   (user_id, event_id, username, content_hash, failures, next_attempt_at, last_error)
		 VALUES (?, ?, ?, ?, ?, ?, ?)
		 ON CONFLICT(user_id, event_id) DO UPDATE SET
		   content_hash = excluded.content_hash, failures = excluded.failures,
		   next_attempt_at = excluded.next_attempt_at,
		   last_error = excluded.last_error,
		   pending_create = CASE WHEN ? THEN NULL ELSE pending_create END`,
	).run(
		userId,
		attempt.eventId,
		username,
		attempt.contentHash,
		attempt.failures,
		attempt.nextAttemptAt,
		attempt.error,
		attempt.refused ? 1 : 0,
	);
}
