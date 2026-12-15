import type { Database } from "bun:sqlite";
import type { ModelMessage } from "@tanstack/ai";
import { db } from "../db.js";
import { createThreadRepo } from "./threadRepo.js";
import { messageRepo } from "./messageRepo.js";
import { getCoachModelSettings } from "./coachSettings.js";
import { getProviderConfig } from "./providerConfig.js";
import { createTrainerToolLoop } from "./trainerToolLoop.js";
import { recordTrainingNoteDefinition } from "./tools/recordTrainingNote.js";
import { buildTrainingStateGuidance } from "./trainingStateGuidance.js";
import { trainingNotesRepo } from "./trainingNotesRepo.js";
import { threadRepo } from "./threadRepo.js";

/**
 * One-time Compare-mode removal and Training-state extraction (ADR-0008).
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

const GENERAL_ACTIVITY_ID = "general";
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

function generalThreadsTranscript(userId: string): string {
	const threads = threadRepo.listByActivity(userId, GENERAL_ACTIVITY_ID);
	const lines: string[] = [];
	for (const thread of threads) {
		const messages = messageRepo.getAll(thread.id);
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
	"You are migrating an athlete's durable coach memory out of old general chat threads into Training state. The athlete never sees this call.",
	"Read the transcript and call record_training_note for each durable item worth remembering between conversations: constraints (injury, availability, time limits), feedback (what works, preferences, responses to training), and the current Plan week's narrative if the chats describe how training is going.",
	"Do not file one-off questions, generic advice, profile values (FTP, zones, goal event), or duplicates of notes already in Training state.",
	"If there is nothing durable to file, call no tools.",
	"Reply with at most the word 'done'.",
].join("\n");

async function extractTrainingStateFromGeneralThreads(userId: string) {
	const transcript = generalThreadsTranscript(userId).trim();
	if (!transcript) return;

	const existingIds = new Set(trainingNotesRepo.list(userId).map((n) => n.id));

	try {
		const model = (await getCoachModelSettings(userId)).coachModel;
		const providerConfig = await getProviderConfig(model);
		if (!providerConfig.apiKey) {
			throw new Error(`${providerConfig.apiKeyEnvName} is not configured`);
		}

		const systemPrompt = [
			EXTRACTION_SYSTEM_PROMPT,
			buildTrainingStateGuidance(userId),
		].join("\n\n");
		const messages: ModelMessage[] = [
			{
				role: "user",
				content: `Past general chat transcript for ${userId}:\n\n${transcript}`,
			},
		];

		const stream = createTrainerToolLoop({
			baseUrl: providerConfig.baseUrl,
			apiKey: providerConfig.apiKey,
			model,
			systemPrompt,
			messages,
			provider: providerConfig.provider,
			includeReasoning: false,
			userId,
			tools: [recordTrainingNoteDefinition],
			maxToolRounds: 3,
		});

		for await (const chunk of stream) {
			if (chunk.type === "RUN_ERROR") {
				throw new Error(chunk.error?.message ?? "Extraction failed");
			}
		}
	} catch (err) {
		// A failed extraction must leave the athlete starting from their previous
		// (normally empty) Training state, not half-extracted notes.
		for (const note of trainingNotesRepo.list(userId)) {
			if (!existingIds.has(note.id)) trainingNotesRepo.delete(userId, note.id);
		}
		throw err;
	}
}

export type TrainingStateExtractor = (userId: string) => Promise<void>;

/**
 * Collapse duplicate coach-written constraint/feedback notes left behind by an
 * interrupted extraction (same user, type, trimmed text, and week key). Keeps
 * the earliest row so the result is deterministic; athlete notes are untouched.
 * Narrative notes are already unique per user+week by index and upsert.
 */
function dedupeExtractedCoachNotes(database: Database): void {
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

	const seen = new Set<string>();
	const duplicateRowIds: number[] = [];
	for (const row of rows) {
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
	let extractedCount = 0;
	for (const userId of userIds) {
		try {
			await extractTrainingState(userId);
			extractedCount++;
		} catch (err) {
			console.error(
				`[compare-removal] Training-state extraction failed for ${userId}; skipping:`,
				err,
			);
		}
	}

	dedupeExtractedCoachNotes(database);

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
		`[compare-removal] Compare mode removed; extracted Training state for ${extractedCount}/${userIds.length} user(s)`,
	);
}
