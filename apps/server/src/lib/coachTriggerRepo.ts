import type {
	CheckinKind,
	CheckinSubject,
	UIToolCall,
} from "@fit-analyzer/shared";
import type { Database } from "bun:sqlite";
import { db } from "../db.js";

export type CoachTriggerStatus =
	| "pending"
	| "running"
	| "done"
	| "skipped"
	| "failed";

export interface CoachTrigger {
	id: string;
	userId: string;
	kind: CheckinKind;
	dedupeKey: string;
	payload: Record<string, unknown>;
	status: CoachTriggerStatus;
	attempts: number;
	nextAttemptAt: string | null;
	outcome: string | null;
	checkinId: string | null;
	createdAt: string;
	processedAt: string | null;
}

interface TriggerRow {
	id: string;
	user_id: string;
	kind: string;
	dedupe_key: string;
	payload: string;
	status: string;
	attempts: number;
	next_attempt_at: string | null;
	outcome: string | null;
	checkin_id: string | null;
	created_at: string;
	processed_at: string | null;
}

function parsePayload(raw: string): Record<string, unknown> {
	try {
		const parsed = JSON.parse(raw);
		return parsed && typeof parsed === "object" && !Array.isArray(parsed)
			? (parsed as Record<string, unknown>)
			: {};
	} catch {
		return {};
	}
}

function rowToTrigger(row: TriggerRow): CoachTrigger {
	return {
		id: row.id,
		userId: row.user_id,
		kind: row.kind as CheckinKind,
		dedupeKey: row.dedupe_key,
		payload: parsePayload(row.payload),
		status: row.status as CoachTriggerStatus,
		attempts: row.attempts,
		nextAttemptAt: row.next_attempt_at,
		outcome: row.outcome,
		checkinId: row.checkin_id,
		createdAt: row.created_at,
		processedAt: row.processed_at,
	};
}

const TRIGGER_COLUMNS = `
  id, user_id, kind, dedupe_key, payload, status, attempts,
  next_attempt_at, outcome, checkin_id, created_at, processed_at
`;

export interface EnqueueTriggerInput {
	id?: string;
	userId: string;
	kind: CheckinKind;
	dedupeKey: string;
	payload: Record<string, unknown>;
	nextAttemptAt?: string | null;
	createdAt?: string;
}

export interface CompleteTriggerCheckinInput {
	id: string;
	triggerId: string;
	userId: string;
	kind: CheckinKind;
	title: string;
	body: string;
	toolCalls: UIToolCall[];
	subject: CheckinSubject;
	pushStatus: "none" | "pending";
	createdAt: string;
}

export type CoachTriggerRepo = ReturnType<typeof createCoachTriggerRepo>;

export function createCoachTriggerRepo(database: Database) {
	const getByIdStmt = database.prepare<TriggerRow, [string]>(
		`SELECT ${TRIGGER_COLUMNS} FROM coach_triggers WHERE id = ?`,
	);
	const getByDedupeStmt = database.prepare<TriggerRow, [string, string]>(
		`SELECT ${TRIGGER_COLUMNS} FROM coach_triggers
		  WHERE user_id = ? AND dedupe_key = ?`,
	);
	const insertStmt = database.prepare(
		`INSERT OR IGNORE INTO coach_triggers
		   (id, user_id, kind, dedupe_key, payload, status, attempts,
		    next_attempt_at, created_at)
		 VALUES (?, ?, ?, ?, ?, 'pending', 0, ?, ?)`,
	);
	const rearmStmt = database.prepare(
		`UPDATE coach_triggers
		    SET status = 'pending', outcome = NULL, processed_at = NULL,
		        next_attempt_at = ?, checkin_id = NULL, attempts = 0
		  WHERE id = ? AND status = 'skipped'`,
	);
	const listDueStmt = database.prepare<TriggerRow, [string]>(
		`SELECT ${TRIGGER_COLUMNS} FROM coach_triggers
		  WHERE status = 'pending'
		    AND (next_attempt_at IS NULL OR next_attempt_at <= ?)
		  ORDER BY created_at ASC, id ASC`,
	);
	const claimStmt = database.prepare(
		`UPDATE coach_triggers
		    SET status = 'running', attempts = attempts + 1
		  WHERE id = ? AND status = 'pending'`,
	);
	const markSkippedStmt = database.prepare(
		`UPDATE coach_triggers
		    SET status = 'skipped', outcome = ?, processed_at = ?
		  WHERE id = ?`,
	);
	const markFailedStmt = database.prepare(
		`UPDATE coach_triggers
		    SET status = 'failed', outcome = ?, processed_at = ?
		  WHERE id = ?`,
	);
	const scheduleRetryStmt = database.prepare(
		`UPDATE coach_triggers
		    SET status = 'pending', outcome = ?, next_attempt_at = ?,
		        processed_at = NULL
		  WHERE id = ?`,
	);
	const markDoneStmt = database.prepare(
		`UPDATE coach_triggers
		    SET status = 'done', checkin_id = ?, processed_at = ?
		  WHERE id = ?`,
	);
	const requeueStmt = database.prepare(
		`UPDATE coach_triggers
		    SET status = 'pending', processed_at = NULL
		  WHERE status = 'running'`,
	);
	const insertCheckinStmt = database.prepare(
		`INSERT INTO coach_checkins
		   (id, user_id, trigger_id, kind, title, body, tool_calls, subject,
		    status, push_status, created_at)
		 VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'unread', ?, ?)`,
	);
	const getCapStmt = database.prepare<
		{
			proactive_processed_date: string | null;
			proactive_processed_count: number | null;
		},
		[string]
	>(
		`SELECT proactive_processed_date, proactive_processed_count
		   FROM user_settings WHERE user_id = ?`,
	);
	const updateCapStmt = database.prepare(
		`UPDATE user_settings
		    SET proactive_processed_date = ?, proactive_processed_count = ?
		  WHERE user_id = ?`,
	);
	const insertCapStmt = database.prepare(
		`INSERT INTO user_settings
		   (user_id, proactive_processed_date, proactive_processed_count)
		 VALUES (?, ?, ?)`,
	);
	const advanceMissedWatermarkStmt = database.prepare(
		`INSERT INTO user_settings (user_id, proactive_missed_check_date)
		 VALUES (?, ?)
		 ON CONFLICT(user_id) DO UPDATE SET
		   proactive_missed_check_date = excluded.proactive_missed_check_date`,
	);

	return {
		/**
		 * Insert a trigger by dedupe key, or re-arm a retryably skipped one
		 * (used by readiness when fresh health arrives after `no_health` /
		 * `plan_unavailable`). Done / permanently skipped triggers stay closed.
		 */
		insertOrReArm(
			input: EnqueueTriggerInput,
			rearmOutcomes: readonly string[] = [],
		): { inserted: boolean; rearmed: boolean; trigger: CoachTrigger } {
			const now = input.createdAt ?? new Date().toISOString();
			const id = input.id ?? crypto.randomUUID();
			const result = insertStmt.run(
				id,
				input.userId,
				input.kind,
				input.dedupeKey,
				JSON.stringify(input.payload),
				input.nextAttemptAt ?? null,
				now,
			);
			if (result.changes > 0) {
				return {
					inserted: true,
					rearmed: false,
					trigger: rowToTrigger(getByIdStmt.get(id) as TriggerRow),
				};
			}
			const existing = getByDedupeStmt.get(
				input.userId,
				input.dedupeKey,
			) as TriggerRow;
			if (
				existing &&
				existing.status === "skipped" &&
				existing.outcome != null &&
				rearmOutcomes.includes(existing.outcome)
			) {
				rearmStmt.run(input.nextAttemptAt ?? null, existing.id);
				return {
					inserted: false,
					rearmed: true,
					trigger: rowToTrigger(getByIdStmt.get(existing.id) as TriggerRow),
				};
			}
			return {
				inserted: false,
				rearmed: false,
				trigger: rowToTrigger(existing),
			};
		},

		getById(id: string): CoachTrigger | null {
			const row = getByIdStmt.get(id) as TriggerRow | undefined;
			return row ? rowToTrigger(row) : null;
		},

		getByDedupeKey(userId: string, dedupeKey: string): CoachTrigger | null {
			const row = getByDedupeStmt.get(userId, dedupeKey) as
				| TriggerRow
				| undefined;
			return row ? rowToTrigger(row) : null;
		},

		/** Oldest due pending triggers first, respecting next_attempt_at. */
		listDue(nowIso: string): CoachTrigger[] {
			return (listDueStmt.all(nowIso) as TriggerRow[]).map(rowToTrigger);
		},

		/** Atomically claim one pending trigger and increment its attempt count. */
		claim(id: string, nowIso = new Date().toISOString()): CoachTrigger | null {
			const result = claimStmt.run(id);
			if (result.changes === 0) return null;
			const row = getByIdStmt.get(id) as TriggerRow | undefined;
			return row ? rowToTrigger(row) : null;
		},

		markSkipped(
			id: string,
			outcome: string,
			nowIso = new Date().toISOString(),
		): void {
			markSkippedStmt.run(outcome, nowIso, id);
		},

		markFailed(
			id: string,
			outcome: string,
			nowIso = new Date().toISOString(),
		): void {
			markFailedStmt.run(outcome, nowIso, id);
		},

		scheduleRetry(id: string, outcome: string, nextAttemptAt: string): void {
			scheduleRetryStmt.run(outcome, nextAttemptAt, id);
		},

		markDone(
			id: string,
			checkinId: string,
			nowIso = new Date().toISOString(),
		): void {
			markDoneStmt.run(checkinId, nowIso, id);
		},

		/** Insert the check-in and mark the trigger done in one transaction. */
		completeTriggerWithCheckin(
			checkin: CompleteTriggerCheckinInput,
			nowIso = new Date().toISOString(),
		): void {
			database.transaction(() => {
				insertCheckinStmt.run(
					checkin.id,
					checkin.userId,
					checkin.triggerId,
					checkin.kind,
					checkin.title,
					checkin.body,
					JSON.stringify(checkin.toolCalls),
					JSON.stringify(checkin.subject),
					checkin.pushStatus,
					checkin.createdAt,
				);
				markDoneStmt.run(checkin.id, nowIso, checkin.triggerId);
			})();
		},

		/** Put interrupted running triggers back in line after a restart. */
		requeueInterrupted(): number {
			return requeueStmt.run().changes;
		},

		/**
		 * Consume one of the daily model-call attempt slots. Resets the counter
		 * when the local date changes. Returns false when the cap is reached.
		 */
		consumeDailyCap(userId: string, localDate: string, cap: number): boolean {
			return database.transaction(() => {
				const row = getCapStmt.get(userId);
				const sameDate = row?.proactive_processed_date === localDate;
				const count = sameDate ? (row?.proactive_processed_count ?? 0) : 0;
				if (count >= cap) return false;
				if (row) {
					updateCapStmt.run(localDate, count + 1, userId);
				} else {
					insertCapStmt.run(userId, localDate, count + 1);
				}
				return true;
			})();
		},

		/**
		 * Insert all missed-workout candidate triggers and advance the
		 * missed-check watermark in one transaction. A provider failure never
		 * reaches this call, so the watermark stays put for the next tick.
		 */
		insertMissedCandidatesAndAdvanceWatermark(
			userId: string,
			date: string,
			candidates: Array<{
				kind: CheckinKind;
				dedupeKey: string;
				payload: Record<string, unknown>;
				nextAttemptAt: string | null;
			}>,
			nowIso = new Date().toISOString(),
		): { inserted: number } {
			return database.transaction(() => {
				let inserted = 0;
				for (const candidate of candidates) {
					const result = insertStmt.run(
						crypto.randomUUID(),
						userId,
						candidate.kind,
						candidate.dedupeKey,
						JSON.stringify(candidate.payload),
						candidate.nextAttemptAt,
						nowIso,
					);
					inserted += result.changes;
				}
				advanceMissedWatermarkStmt.run(userId, date);
				return { inserted };
			})();
		},
	};
}

export const coachTriggerRepo = createCoachTriggerRepo(db);
