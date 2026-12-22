import type {
	CheckinKind,
	CheckinPushStatus,
	CheckinStatus,
	CheckinSubject,
	UIToolCall,
} from "@fit-analyzer/shared";
import type { Database } from "bun:sqlite";
import { db } from "../db.js";

export interface CoachCheckinRecord {
	id: string;
	userId: string;
	triggerId: string;
	kind: CheckinKind;
	title: string;
	body: string;
	toolCalls: UIToolCall[];
	subject: CheckinSubject;
	status: CheckinStatus;
	pushStatus: CheckinPushStatus;
	pushedAt: string | null;
	pushError: string | null;
	createdAt: string;
}

interface CheckinRow {
	id: string;
	user_id: string;
	trigger_id: string;
	kind: string;
	title: string;
	body: string;
	tool_calls: string;
	subject: string;
	status: string;
	push_status: string;
	pushed_at: string | null;
	push_error: string | null;
	created_at: string;
}

const CHECKIN_COLUMNS = `
  id, user_id, trigger_id, kind, title, body, tool_calls, subject,
  status, push_status, pushed_at, push_error, created_at
`;

function parseJsonArray<T>(raw: string): T[] {
	try {
		const parsed = JSON.parse(raw);
		return Array.isArray(parsed) ? (parsed as T[]) : [];
	} catch {
		return [];
	}
}

function parseSubject(raw: string): CheckinSubject {
	try {
		const parsed = JSON.parse(raw) as Partial<CheckinSubject>;
		if (parsed.type === "ride" && typeof parsed.rideKey === "string") {
			return { type: "ride", rideKey: parsed.rideKey };
		}
		if (parsed.type === "date" && typeof parsed.date === "string") {
			return { type: "date", date: parsed.date };
		}
	} catch {
		/* fall through */
	}
	return { type: "date", date: "" };
}

function rowToRecord(row: CheckinRow): CoachCheckinRecord {
	return {
		id: row.id,
		userId: row.user_id,
		triggerId: row.trigger_id,
		kind: row.kind as CheckinKind,
		title: row.title,
		body: row.body,
		toolCalls: parseJsonArray<UIToolCall>(row.tool_calls),
		subject: parseSubject(row.subject),
		status: row.status as CheckinStatus,
		pushStatus: row.push_status as CheckinPushStatus,
		pushedAt: row.pushed_at,
		pushError: row.push_error,
		createdAt: row.created_at,
	};
}

export interface InsertCheckinInput {
	id?: string;
	userId: string;
	triggerId: string;
	kind: CheckinKind;
	title: string;
	body: string;
	toolCalls?: UIToolCall[];
	subject: CheckinSubject;
	status?: CheckinStatus;
	pushStatus?: CheckinPushStatus;
	createdAt?: string;
}

export interface CheckinListOptions {
	limit?: number;
	before?: string | null;
	kind?: CheckinKind | null;
	rideKey?: string | null;
	date?: string | null;
}

export function encodeCheckinCursor(createdAt: string, id: string): string {
	return `${createdAt}|${id}`;
}

export function decodeCheckinCursor(
	cursor: string,
): { createdAt: string; id: string } | null {
	const idx = cursor.lastIndexOf("|");
	if (idx <= 0) return null;
	return {
		createdAt: cursor.slice(0, idx),
		id: cursor.slice(idx + 1),
	};
}

/** Shared INSERT statement so trigger and check-in repos share one column list. */
export function prepareCheckinInsert(database: Database) {
	return database.prepare(
		`INSERT INTO coach_checkins
		   (id, user_id, trigger_id, kind, title, body, tool_calls, subject,
		    status, push_status, created_at)
		 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
	);
}

export type CoachCheckinRepo = ReturnType<typeof createCoachCheckinRepo>;

export function createCoachCheckinRepo(database: Database) {
	const getByIdStmt = database.prepare<CheckinRow, [string, string]>(
		`SELECT ${CHECKIN_COLUMNS} FROM coach_checkins
		  WHERE id = ? AND user_id = ?`,
	);
	const insertStmt = prepareCheckinInsert(database);
	const unreadCountStmt = database.prepare<{ c: number }, [string]>(
		"SELECT COUNT(*) AS c FROM coach_checkins WHERE user_id = ? AND status = 'unread'",
	);
	const markReadStmt = database.prepare(
		"UPDATE coach_checkins SET status = 'read' WHERE id = ? AND user_id = ? AND status = 'unread'",
	);
	const markDismissedStmt = database.prepare(
		"UPDATE coach_checkins SET status = 'dismissed' WHERE id = ? AND user_id = ?",
	);
	const markAllReadStmt = database.prepare(
		"UPDATE coach_checkins SET status = 'read' WHERE user_id = ? AND status = 'unread'",
	);
	const listPendingPushStmt = database.prepare<CheckinRow, [string]>(
		`SELECT ${CHECKIN_COLUMNS} FROM coach_checkins
		  WHERE user_id = ? AND push_status = 'pending'
		  ORDER BY created_at ASC, id ASC`,
	);
	const listPendingUsersStmt = database.prepare<{ user_id: string }, []>(
		`SELECT DISTINCT user_id FROM coach_checkins
		  WHERE push_status = 'pending'`,
	);
	const claimPushStmt = database.prepare(
		`UPDATE coach_checkins SET push_status = 'sending'
		  WHERE id = ? AND user_id = ? AND push_status = 'pending'`,
	);
	const markPushSentStmt = database.prepare(
		`UPDATE coach_checkins
		    SET push_status = 'sent', pushed_at = ?, push_error = NULL
		  WHERE id = ? AND user_id = ? AND push_status = 'sending'`,
	);
	const markPushSkippedStmt = database.prepare(
		`UPDATE coach_checkins
		    SET push_status = 'skipped', push_error = ?
		  WHERE id = ? AND user_id = ? AND push_status = 'pending'`,
	);
	const markPushErrorStmt = database.prepare(
		`UPDATE coach_checkins
		    SET push_status = 'error', push_error = ?
		  WHERE id = ? AND user_id = ? AND push_status = 'sending'`,
	);
	const recoverSendingStmt = database.prepare(
		`UPDATE coach_checkins
		    SET push_status = 'error', push_error = 'Interrupted while sending'
		  WHERE push_status = 'sending'`,
	);
	const countPushedStmt = database.prepare<
		{ c: number },
		[string, string, string]
	>(
		`SELECT COUNT(*) AS c FROM coach_checkins
		  WHERE user_id = ? AND push_status = 'sent'
		    AND pushed_at IS NOT NULL AND pushed_at >= ? AND pushed_at < ?`,
	);
	const pruneCheckinsStmt = database.prepare(
		`DELETE FROM coach_checkins
		  WHERE status = 'dismissed' AND created_at < ?`,
	);
	const pruneTriggersStmt = database.prepare(
		`DELETE FROM coach_triggers
		  WHERE status IN ('done', 'skipped', 'failed') AND created_at < ?`,
	);

	const getById = (userId: string, id: string): CoachCheckinRecord | null => {
		const row = getByIdStmt.get(id, userId) as CheckinRow | undefined;
		return row ? rowToRecord(row) : null;
	};

	const updateIds = (
		ids: readonly string[],
		run: (id: string) => number,
	): number =>
		database.transaction(() =>
			ids.reduce((changes, id) => changes + run(id), 0),
		)();

	return {
		insert(input: InsertCheckinInput): CoachCheckinRecord {
			const record: CoachCheckinRecord = {
				id: input.id ?? crypto.randomUUID(),
				userId: input.userId,
				triggerId: input.triggerId,
				kind: input.kind,
				title: input.title,
				body: input.body,
				toolCalls: input.toolCalls ?? [],
				subject: input.subject,
				status: input.status ?? "unread",
				pushStatus: input.pushStatus ?? "none",
				pushedAt: null,
				pushError: null,
				createdAt: input.createdAt ?? new Date().toISOString(),
			};
			insertStmt.run(
				record.id,
				record.userId,
				record.triggerId,
				record.kind,
				record.title,
				record.body,
				JSON.stringify(record.toolCalls),
				JSON.stringify(record.subject),
				record.status,
				record.pushStatus,
				record.createdAt,
			);
			return record;
		},

		getById,

		list(
			userId: string,
			options: CheckinListOptions = {},
		): { items: CoachCheckinRecord[]; nextCursor: string | null } {
			const limit = Math.min(200, Math.max(1, options.limit ?? 50));
			const clauses = ["user_id = ?", "status != 'dismissed'"];
			const params: (string | number)[] = [userId];
			if (options.kind) {
				clauses.push("kind = ?");
				params.push(options.kind);
			}
			if (options.rideKey) {
				clauses.push(
					"json_extract(subject, '$.type') = 'ride' AND json_extract(subject, '$.rideKey') = ?",
				);
				params.push(options.rideKey);
			}
			if (options.date) {
				clauses.push(
					"json_extract(subject, '$.type') = 'date' AND json_extract(subject, '$.date') = ?",
				);
				params.push(options.date);
			}
			if (options.before) {
				const cursor = decodeCheckinCursor(options.before);
				if (cursor) {
					clauses.push("(created_at < ? OR (created_at = ? AND id < ?))");
					params.push(cursor.createdAt, cursor.createdAt, cursor.id);
				}
			}
			const sql = `SELECT ${CHECKIN_COLUMNS} FROM coach_checkins
			  WHERE ${clauses.join(" AND ")}
			  ORDER BY created_at DESC, id DESC
			  LIMIT ?`;
			params.push(limit + 1);
			const rows = database.prepare(sql).all(...params) as CheckinRow[];
			const hasMore = rows.length > limit;
			const page = hasMore ? rows.slice(0, limit) : rows;
			const items = page.map(rowToRecord);
			const last = items[items.length - 1];
			return {
				items,
				nextCursor:
					hasMore && last ? encodeCheckinCursor(last.createdAt, last.id) : null,
			};
		},

		markRead(userId: string, id: string): CoachCheckinRecord | null {
			markReadStmt.run(id, userId);
			return getById(userId, id);
		},

		markDismissed(userId: string, id: string): CoachCheckinRecord | null {
			markDismissedStmt.run(id, userId);
			return getById(userId, id);
		},

		markAllRead(userId: string): number {
			return markAllReadStmt.run(userId).changes;
		},

		unreadCount(userId: string): number {
			return unreadCountStmt.get(userId)?.c ?? 0;
		},

		listPendingPush(userId: string): CoachCheckinRecord[] {
			return listPendingPushStmt.all(userId).map(rowToRecord);
		},

		listUserIdsWithPendingPushes(): string[] {
			return listPendingUsersStmt.all().map((row) => row.user_id);
		},

		/** Atomically claim pending rows for sending. Returns the claimed ids. */
		claimPendingPush(userId: string, ids: readonly string[]): string[] {
			return database.transaction(() => {
				const claimed: string[] = [];
				for (const id of ids) {
					if (claimPushStmt.run(id, userId).changes > 0) claimed.push(id);
				}
				return claimed;
			})();
		},

		markPushSent(
			userId: string,
			ids: readonly string[],
			pushedAt: string,
		): number {
			return updateIds(
				ids,
				(id) => markPushSentStmt.run(pushedAt, id, userId).changes,
			);
		},

		markPushSkipped(
			userId: string,
			ids: readonly string[],
			reason: string,
		): number {
			return updateIds(
				ids,
				(id) => markPushSkippedStmt.run(reason, id, userId).changes,
			);
		},

		markPushError(
			userId: string,
			ids: readonly string[],
			error: string,
		): number {
			return updateIds(
				ids,
				(id) => markPushErrorStmt.run(error, id, userId).changes,
			);
		},

		/** Startup recovery: leftover sending rows become error (at-most-once). */
		recoverSendingPushes(): number {
			return recoverSendingStmt.run().changes;
		},

		countPushedBetween(
			userId: string,
			startIso: string,
			endIso: string,
		): number {
			return countPushedStmt.get(userId, startIso, endIso)?.c ?? 0;
		},

		/** Prune dismissed check-ins and terminal triggers older than cutoff. */
		pruneRetention(cutoffIso: string): {
			checkins: number;
			triggers: number;
		} {
			return database.transaction(() => ({
				checkins: pruneCheckinsStmt.run(cutoffIso).changes,
				triggers: pruneTriggersStmt.run(cutoffIso).changes,
			}))();
		},
	};
}

export const coachCheckinRepo = createCoachCheckinRepo(db);
