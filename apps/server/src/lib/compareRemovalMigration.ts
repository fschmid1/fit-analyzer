import { GENERAL_ACTIVITY_ID } from "@fit-analyzer/shared";
import type { Database } from "bun:sqlite";
import type { TrainingNotesRepo } from "./trainingNotesRepo.js";
import { db } from "../db.js";
import { createThreadRepo } from "./threadRepo.js";
import { messageRepo } from "./messageRepo.js";
import { runHiddenTrainingStateCall } from "./hiddenTrainingStateCall.js";
import { trainingNotesRepo } from "./trainingNotesRepo.js";
import { threadRepo } from "./threadRepo.js";

/**
 * One-time Compare-mode removal and Training state extraction (ADR-0009).
 * Runs at server start when the legacy compare columns still exist:
 *
 * 1. Extract Training state from each user's general threads using their
 *    global coach model. A failed per-user extraction is logged and skipped;
 *    the athlete's threads stay readable. This runs first so a crash or
 *    failure cannot strand users after the legacy columns are gone.
 * 2. Dedupe coach constraint/feedback notes so extraction can safely be
 *    re-run after a crash without creating duplicate Training notes.
 * 3. In one transaction, delete the threads listed in each user's
 *    compare_thread_ids (only threads that user owns) and drop both Compare
 *    settings columns. If the transaction fails, the columns remain in place
 *    and the next start retries safely.
 */

const MAX_TRANSCRIPT_CHARS = 60_000;

export function parseCompareThreadIds(raw: unknown): string[] {
	if (typeof raw !== "string" || !raw) return [];
	try {
		const parsed = JSON.parse(raw);
		if (!Array.isArray(parsed)) return [];
		return parsed.filter((value): value is string => typeof value === "string");
	} catch {
		return [];
	}
}

function getColumnNames(database: Database, table: string): Set<string> {
	const rows = database.prepare(`PRAGMA table_info(${table})`).all() as Array<{
		name: string;
	}>;
	return new Set(rows.map((row) => row.name));
}

function generalThreadUsers(database: Database): string[] {
	const rows = database
		.prepare(
			"SELECT DISTINCT user_id FROM trainer_chats WHERE activity_id = ? ORDER BY user_id",
		)
		.all(GENERAL_ACTIVITY_ID) as Array<{ user_id: string }>;
	return rows.map((row) => row.user_id);
}

/** The stores a Training state extraction reads from and writes to. */
export interface TrainingStateExtractionRepos {
	threads: Pick<typeof threadRepo, "listByActivity">;
	messages: Pick<typeof messageRepo, "getAll">;
	notes: Pick<TrainingNotesRepo, "list" | "delete" | "update">;
}

function generalThreadsTranscript(
	repos: TrainingStateExtractionRepos,
	userId: string,
): string {
	const threads = repos.threads.listByActivity(userId, GENERAL_ACTIVITY_ID);
	const lines: string[] = [];
	for (const thread of threads) {
		const messages = repos.messages.getAll(thread.id);
		const threadLines: string[] = [];
		for (const message of messages) {
			const text = message.content.trim();
			if (!text) continue;
			const speaker = message.role === "user" ? "Athlete" : "Coach";
			threadLines.push(`${speaker}: ${text}`);
		}
		if (threadLines.length > 0) {
			lines.push(`--- Thread: ${thread.name} ---\n${threadLines.join("\n")}`);
		}
	}
	const transcript = lines.join("\n\n");
	if (transcript.length <= MAX_TRANSCRIPT_CHARS) return transcript;
	return transcript.slice(-MAX_TRANSCRIPT_CHARS);
}

const EXTRACTION_SYSTEM_PROMPT = [
	"You are migrating an athlete's durable Training state out of old general chat threads into Training state. The athlete never sees this call.",
	"Read the transcript and call record_training_note for each durable item worth keeping in Training state between conversations: constraints (injury, availability, time limits), feedback (what works, preferences, responses to training), and the current Plan week's narrative if the chats describe how training is going.",
	"Do not file one-off questions, generic advice, profile values (FTP, zones, goal event), or duplicates of notes already in Training state.",
	"If there is nothing durable to file, call no tools.",
	"Reply with at most the word 'done'.",
].join("\n");

/**
 * Build the general-thread extractor over explicit repos, so tests can run
 * it against a test database.
 */
export function createTrainingStateExtractor(
	repos: TrainingStateExtractionRepos,
	runCall: typeof runHiddenTrainingStateCall = runHiddenTrainingStateCall,
): TrainingStateExtractor {
	return async (userId: string) => {
		const transcript = generalThreadsTranscript(repos, userId).trim();
		if (!transcript) return;

		// Snapshot so a failure can restore the athlete's previous Training
		// state, including a narrative the extraction rewrote in place.
		const existingNotes = repos.notes.list(userId);

		try {
			await runCall({
				userId,
				instructionPrompt: EXTRACTION_SYSTEM_PROMPT,
				userMessage: `Past general chat transcript for ${userId}:\n\n${transcript}`,
				maxToolRounds: 3,
				failureMessage: "Extraction failed",
				onMissingApiKey: (apiKeyEnvName) => {
					throw new Error(`${apiKeyEnvName} is not configured`);
				},
			});
		} catch (err) {
			// A failed extraction must leave the athlete starting from their
			// previous (normally empty) Training state, not half-extracted notes.
			const beforeById = new Map(existingNotes.map((n) => [n.id, n]));
			for (const note of repos.notes.list(userId)) {
				const before = beforeById.get(note.id);
				if (!before) repos.notes.delete(userId, note.id);
				else if (before.text !== note.text && before.author === "coach") {
					repos.notes.update(userId, note.id, { text: before.text });
				}
			}
			throw err;
		}
	};
}

export type TrainingStateExtractor = (userId: string) => Promise<void>;

const extractTrainingStateFromGeneralThreads: TrainingStateExtractor =
	createTrainingStateExtractor({
		threads: threadRepo,
		messages: messageRepo,
		notes: trainingNotesRepo,
	});

/**
 * Collapse duplicate coach-written constraint/feedback notes left behind by an
 * interrupted extraction (same user, type, trimmed text, and week key). Keeps
 * the earliest row so the result is deterministic; athlete notes are untouched.
 * Narrative notes are already unique per user+week by index and upsert.
 */
function dedupeExtractedCoachNotes(
	database: Database,
	userIds: string[],
): void {
	if (userIds.length === 0) return;
	const rows = database
		.prepare(
			`SELECT rowid AS rowId, user_id AS userId, type, text, week_key AS weekKey
			   FROM training_notes
			  WHERE author = 'coach' AND type IN ('constraint', 'feedback')
			  ORDER BY rowid ASC`,
		)
		.all() as Array<{
		rowId: number;
		userId: string;
		type: string;
		text: string;
		weekKey: string | null;
	}>;
	if (rows.length === 0) return;

	const targetUsers = new Set(userIds);
	const seen = new Set<string>();
	const duplicateRowIds: number[] = [];
	for (const row of rows) {
		if (!targetUsers.has(row.userId)) continue;
		const key = JSON.stringify([
			row.userId,
			row.type,
			row.text.trim(),
			row.weekKey ?? null,
		]);
		if (seen.has(key)) duplicateRowIds.push(row.rowId);
		else seen.add(key);
	}
	if (duplicateRowIds.length === 0) return;

	const deleteStmt = database.prepare(
		"DELETE FROM training_notes WHERE rowid = ?",
	);
	database.transaction(() => {
		for (const rowId of duplicateRowIds) deleteStmt.run(rowId);
	})();
}

/**
 * Run the one-time Compare removal migration. No-op when the legacy compare
 * columns are already gone, so it is safe to call on every server start.
 */
export async function runCompareRemovalMigration(
	database: Database = db,
	extractTrainingState: TrainingStateExtractor = extractTrainingStateFromGeneralThreads,
): Promise<void> {
	const columns = getColumnNames(database, "user_settings");
	const hasThreadIds = columns.has("compare_thread_ids");
	const hasEnabled = columns.has("compare_enabled");
	if (!hasThreadIds && !hasEnabled) return;

	console.log("[compare-removal] Starting one-time Compare-mode migration");

	const userIds = generalThreadUsers(database);
	const extractedUserIds: string[] = [];
	for (const userId of userIds) {
		try {
			await extractTrainingState(userId);
			extractedUserIds.push(userId);
		} catch (err) {
			console.error(
				`[compare-removal] Training state extraction failed for ${userId}; skipping:`,
				err,
			);
		}
	}

	// Only users whose extraction completed are deduped; a skipped user's
	// Training state is left exactly as the failure handling restored it.
	dedupeExtractedCoachNotes(database, extractedUserIds);

	const threads = createThreadRepo(database);
	try {
		database.transaction(() => {
			if (hasThreadIds) {
				const rows = database
					.prepare("SELECT user_id, compare_thread_ids FROM user_settings")
					.all() as Array<{
					user_id: string;
					compare_thread_ids: string | null;
				}>;
				for (const row of rows) {
					for (const threadId of parseCompareThreadIds(
						row.compare_thread_ids,
					)) {
						// Only threads this user owns may be deleted.
						if (!threads.getById(row.user_id, threadId)) continue;
						threads.delete(row.user_id, threadId);
					}
				}
			}

			for (const column of ["compare_thread_ids", "compare_enabled"] as const) {
				if (!columns.has(column)) continue;
				database.exec(`ALTER TABLE user_settings DROP COLUMN ${column}`);
			}
		})();
	} catch (err) {
		console.error(
			"[compare-removal] Failed to remove Compare mode; legacy columns left in place for retry:",
			err,
		);
		return;
	}

	console.log(
		`[compare-removal] Compare mode removed; extracted Training state for ${extractedUserIds.length}/${userIds.length} user(s)`,
	);
}
