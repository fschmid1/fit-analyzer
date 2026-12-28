import type {
	TrainerAttachmentRef,
	TrainerMessage,
	UIToolCall,
} from "@fit-analyzer/shared";
import type { Database } from "bun:sqlite";
import { db } from "../db.js";
import {
	createAttachmentRepo,
	parseAttachmentRefs,
	serializeAttachmentRefs,
} from "./attachmentRepo.js";

// ─── Row shapes ───────────────────────────────────────────────────────────────

interface MessageRow {
	id: string;
	role: string;
	content: string;
	createdAt: string;
	toolCalls: unknown;
	attachments: unknown;
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

function parseToolCalls(raw: unknown): UIToolCall[] | undefined {
	if (raw == null || raw === "") return undefined;
	if (typeof raw !== "string") return undefined;
	try {
		const parsed = JSON.parse(raw);
		if (!Array.isArray(parsed)) return undefined;
		return parsed as UIToolCall[];
	} catch {
		return undefined;
	}
}

export function serializeToolCalls(
	toolCalls: UIToolCall[] | undefined,
): string | null {
	if (!toolCalls || toolCalls.length === 0) return null;
	return JSON.stringify(toolCalls);
}

export { serializeAttachmentRefs };

/** A message id that already belongs to a message in another thread. */
export class MessageIdConflictError extends Error {
	constructor() {
		super("Message id already in use");
		this.name = "MessageIdConflictError";
	}
}

/** Epoch millis of a stored timestamp; SQLite's own format is UTC without a zone. */
function storedMillis(value: string): number {
	return Date.parse(
		value.includes("T") ? value : `${value.replace(" ", "T")}Z`,
	);
}

function rowToTrainerMessage(row: MessageRow): TrainerMessage {
	const msg: TrainerMessage = {
		id: row.id,
		role: row.role as "user" | "assistant",
		content: row.content,
		createdAt: row.createdAt,
	};
	const toolCalls = parseToolCalls(row.toolCalls);
	if (toolCalls && toolCalls.length > 0) {
		msg.toolCalls = toolCalls;
	}
	const attachments = parseAttachmentRefs(row.attachments);
	if (attachments && attachments.length > 0) {
		msg.attachments = attachments;
	}
	return msg;
}

// ─── Pagination result ────────────────────────────────────────────────────────

export interface MessagePage {
	/** Ascending messages (oldest → newest) ready for chat rendering. */
	messages: TrainerMessage[];
	/** Cursor for the next (older) page; `null` when no more history exists. */
	nextCursor: string | null;
	/** True when there are older messages available beyond `messages`. */
	hasMore: boolean;
	/** Total number of messages persisted for the thread. */
	total: number;
}

// ─── Factory ──────────────────────────────────────────────────────────────────

export type MessageRepo = ReturnType<typeof createMessageRepo>;

/**
 * Create a message repository bound to a specific SQLite database.
 * Production code uses the shared `db` singleton (see `messageRepo` below);
 * tests pass an in-memory database so they never touch disk.
 */
export function createMessageRepo(database: Database) {
	const getAllStmt = database.prepare(
		`SELECT id, role, content, created_at as createdAt, tool_calls as toolCalls, attachments
	      FROM trainer_messages
	      WHERE chat_id = ?
	      ORDER BY created_at ASC, id ASC`,
	);

	const getPageStmt = database.prepare(
		`SELECT id, role, content, created_at as createdAt, tool_calls as toolCalls, attachments
	      FROM trainer_messages
	      WHERE chat_id = ?
	        AND (created_at < ? OR (created_at = ? AND id < ?))
	      ORDER BY created_at DESC, id DESC
	      LIMIT ?`,
	);

	const getLatestStmt = database.prepare(
		`SELECT id, role, content, created_at as createdAt, tool_calls as toolCalls, attachments
	      FROM trainer_messages
	      WHERE chat_id = ?
	      ORDER BY created_at DESC, id DESC
	      LIMIT ?`,
	);

	const countStmt = database.prepare(
		"SELECT COUNT(*) as c FROM trainer_messages WHERE chat_id = ?",
	);

	const threadOwnedBy =
		"chat_id IN (SELECT id FROM trainer_chats WHERE id = ? AND user_id = ?)";

	const deleteAfterStmt = database.prepare(
		`DELETE FROM trainer_messages
	      WHERE ${threadOwnedBy}
	        AND (created_at, id) > (
	          SELECT anchor.created_at, anchor.id FROM trainer_messages anchor
	          WHERE anchor.id = ? AND anchor.chat_id = trainer_messages.chat_id
	        )`,
	);

	const deleteOneStmt = database.prepare(
		`DELETE FROM trainer_messages WHERE ${threadOwnedBy} AND id = ?`,
	);

	const insertStmt = database.prepare(
		`INSERT INTO trainer_messages (id, chat_id, role, content, created_at, tool_calls, attachments)
	      VALUES (?, ?, ?, ?, ?, ?, ?)`,
	);

	const touchThreadStmt = database.prepare(
		`UPDATE trainer_chats SET updated_at = datetime('now') WHERE id = ?`,
	);

	const ownerThreadStmt = database.prepare(
		"SELECT chat_id as threadId FROM trainer_messages WHERE id = ?",
	);

	const createdAtStmt = database.prepare(
		"SELECT created_at as createdAt FROM trainer_messages WHERE chat_id = ? AND id = ?",
	);

	const hasLaterStmt = database.prepare(
		`SELECT 1 FROM trainer_messages
	      WHERE chat_id = ? AND (created_at, id) > (?, ?) LIMIT 1`,
	);

	function insert(threadId: string, m: TrainerMessage): void {
		insertStmt.run(
			m.id,
			threadId,
			m.role,
			m.content,
			m.createdAt,
			serializeToolCalls(m.toolCalls),
			serializeAttachmentRefs(m.attachments),
		);
	}

	function alreadyStored(threadId: string, messageId: string): boolean {
		const owner = ownerThreadStmt.get(messageId) as {
			threadId: string;
		} | null;
		if (!owner) return false;
		if (owner.threadId !== threadId) throw new MessageIdConflictError();
		return true;
	}

	/**
	 * Timestamp that sorts a new message last in its thread, whatever the
	 * client's clock says. It leaves a free millisecond after the previous
	 * message for that one's late reply (see `insertReply`).
	 */
	function createdAtForEnd(threadId: string, createdAt: string): string {
		const last = getLatestStmt.get(threadId, 1) as MessageRow | null;
		const lastMs = last ? storedMillis(last.createdAt) : Number.NaN;
		if (Number.isNaN(lastMs)) return createdAt;
		return new Date(Math.max(Date.parse(createdAt), lastMs + 2)).toISOString();
	}

	/** Delete messages, then drop the attachments only they referenced. */
	function remove(threadId: string, run: () => number): number {
		return database.transaction(() => {
			const deleted = run();
			if (deleted > 0) {
				touchThreadStmt.run(threadId);
				createAttachmentRepo(database).deleteUnreferenced();
			}
			return deleted;
		})();
	}

	return {
		/** All messages for a thread, ascending (oldest → newest). */
		getAll(threadId: string): TrainerMessage[] {
			return (getAllStmt.all(threadId) as MessageRow[]).map(
				rowToTrainerMessage,
			);
		},

		/**
		 * One page of messages, newest-first internally then flipped to
		 * ascending for rendering. Accepts an optional `cursor` of the form
		 * `createdAt|id` returned from a previous page.
		 */
		getPage(
			threadId: string,
			cursor: string | null,
			limit: number,
		): MessagePage {
			let page: MessageRow[];
			if (cursor) {
				const sep = cursor.indexOf("|");
				const cursorCreatedAt = sep === -1 ? cursor : cursor.slice(0, sep);
				const cursorId = sep === -1 ? "" : cursor.slice(sep + 1);
				// SQLite returns UTC ISO strings; keep as-is for the comparison.
				page = getPageStmt.all(
					threadId,
					cursorCreatedAt,
					cursorCreatedAt,
					cursorId,
					limit + 1,
				) as MessageRow[];
			} else {
				page = getLatestStmt.all(threadId, limit + 1) as MessageRow[];
			}

			const hasMore = page.length > limit;
			const trimmed = hasMore ? page.slice(0, limit) : page;
			// We pulled most-recent-first; flip back to ascending so the chat
			// renders oldest → newest.
			const messages = trimmed.reverse().map(rowToTrainerMessage);

			let nextCursor: string | null = null;
			if (hasMore) {
				const oldest = trimmed[0];
				nextCursor = `${oldest.createdAt}|${oldest.id}`;
			}

			const { c: total } = countStmt.get(threadId) as { c: number };

			return { messages, nextCursor, hasMore, total };
		},

		/**
		 * Append messages to the end of a thread, in the given order. A message
		 * already stored in the thread is left untouched, so a resend never
		 * duplicates a turn. Returns the ids that were inserted; throws
		 * `MessageIdConflictError` when an id belongs to another thread.
		 */
		appendIfAbsent(threadId: string, messages: TrainerMessage[]): string[] {
			const inserted: string[] = [];
			database.transaction(() => {
				for (const m of messages) {
					if (alreadyStored(threadId, m.id)) continue;
					insert(threadId, {
						...m,
						createdAt: createdAtForEnd(threadId, m.createdAt),
					});
					inserted.push(m.id);
				}
				if (inserted.length > 0) touchThreadStmt.run(threadId);
			})();
			return inserted;
		},

		/**
		 * Store the coach's reply under the question it answers. A stopped run
		 * can settle after the athlete has already asked the next question, so
		 * the reply is not always the newest message.
		 */
		insertReply(
			threadId: string,
			reply: TrainerMessage,
			questionId: string | undefined,
		): void {
			database.transaction(() => {
				if (alreadyStored(threadId, reply.id)) return;
				const question = questionId
					? (createdAtStmt.get(threadId, questionId) as {
							createdAt: string;
						} | null)
					: null;
				const superseded =
					question &&
					hasLaterStmt.get(threadId, question.createdAt, questionId ?? "");
				insert(threadId, {
					...reply,
					createdAt: superseded
						? new Date(storedMillis(question.createdAt) + 1).toISOString()
						: createdAtForEnd(threadId, reply.createdAt),
				});
				touchThreadStmt.run(threadId);
			})();
		},

		/**
		 * Delete every message after `messageId`, keeping that message. Nothing
		 * is deleted when the thread is not the user's or does not hold the
		 * message. Returns the number of deleted messages.
		 */
		truncateAfter(userId: string, threadId: string, messageId: string): number {
			return remove(
				threadId,
				() => deleteAfterStmt.run(threadId, userId, messageId).changes,
			);
		},

		/** Delete one message of the user's thread. False when it is not there. */
		deleteMessage(
			userId: string,
			threadId: string,
			messageId: string,
		): boolean {
			return (
				remove(
					threadId,
					() => deleteOneStmt.run(threadId, userId, messageId).changes,
				) > 0
			);
		},

		/**
		 * Insert many messages for a thread in a single transaction. Used by
		 * compaction forks and imports where the thread row is created
		 * separately by the caller. The fork shares attachment rows with the
		 * source thread by reference.
		 */
		insertMany(threadId: string, messages: TrainerMessage[]): void {
			database.transaction(() => {
				for (const m of messages) insert(threadId, m);
			})();
		},

		/** Count messages for a thread. */
		count(threadId: string): number {
			const { c } = countStmt.get(threadId) as { c: number };
			return c;
		},
	};
}

// ─── Default singleton instance ───────────────────────────────────────────────

/**
 * SQLite repository for trainer messages (`trainer_messages`), bound to the
 * shared `db` singleton. Owns all message reads, pagination, appends and
 * deletes. The route handler deals only in `TrainerMessage`
 * objects and cursor strings.
 */
export const messageRepo = createMessageRepo(db);
