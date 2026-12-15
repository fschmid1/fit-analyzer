import type { Database } from "bun:sqlite";
import type {
	TrainingNote,
	TrainingNoteAuthor,
	TrainingNoteType,
} from "@fit-analyzer/shared";
import { addDays } from "@fit-analyzer/shared";
import { db } from "../db.js";

/** How many weeks of weekly narrative the coach prompt carries. */
export const TRAINING_STATE_NARRATIVE_WEEKS = 8;

interface TrainingNoteRow {
	id: string;
	type: string;
	text: string;
	untilDate: string | null;
	writtenDate: string;
	author: string;
	weekKey: string | null;
	createdAt: string;
	updatedAt: string;
}

function rowToNote(row: TrainingNoteRow): TrainingNote {
	return {
		id: row.id,
		type: row.type as TrainingNoteType,
		text: row.text,
		untilDate: row.untilDate,
		writtenDate: row.writtenDate,
		author: row.author as TrainingNoteAuthor,
		weekKey: row.weekKey,
		createdAt: row.createdAt,
		updatedAt: row.updatedAt,
	};
}

function todayDate(): string {
	return new Date().toISOString().slice(0, 10);
}

export interface CreateTrainingNoteInput {
	type: TrainingNoteType;
	text: string;
	untilDate?: string | null;
	author: TrainingNoteAuthor;
	writtenDate?: string;
	weekKey?: string | null;
}

export interface UpdateTrainingNoteInput {
	text?: string;
	untilDate?: string | null;
	author?: TrainingNoteAuthor;
}

export type TrainingNotesRepo = ReturnType<typeof createTrainingNotesRepo>;

/**
 * Training state persistence (ADR-0008). Notes are owned per user; every query
 * is keyed by user_id so a note can never leak across athletes. Coach writes
 * use `create` for constraints/feedback and `upsertCoachNarrative` for the
 * weekly narrative; athlete hand-written notes are marked `author = 'athlete'`
 * and the coach never overwrites them.
 */
export function createTrainingNotesRepo(database: Database) {
	const selectColumns = `
		id, type, text, until_date AS untilDate, written_date AS writtenDate,
		author, week_key AS weekKey, created_at AS createdAt, updated_at AS updatedAt
	`;

	const listStmt = database.prepare(
		`SELECT ${selectColumns}
		   FROM training_notes
		  WHERE user_id = ?
		  ORDER BY written_date DESC, created_at DESC, id DESC`,
	);

	const getByIdStmt = database.prepare(
		`SELECT ${selectColumns}
		   FROM training_notes
		  WHERE id = ? AND user_id = ?`,
	);

	const insertStmt = database.prepare(
		`INSERT INTO training_notes
			(id, user_id, type, text, until_date, written_date, author, week_key, created_at, updated_at)
		 VALUES (?, ?, ?, ?, ?, ?, ?, ?, datetime('now'), datetime('now'))`,
	);

	const updateStmt = database.prepare(
		`UPDATE training_notes
		    SET text = ?,
		        until_date = ?,
		        author = COALESCE(?, author),
		        updated_at = datetime('now')
		  WHERE id = ? AND user_id = ?`,
	);

	const deleteStmt = database.prepare(
		"DELETE FROM training_notes WHERE id = ? AND user_id = ?",
	);

	const getNarrativeWeekStmt = database.prepare(
		`SELECT ${selectColumns}
		   FROM training_notes
		  WHERE user_id = ? AND type = 'narrative' AND week_key = ?`,
	);

	const updateNarrativeStmt = database.prepare(
		`UPDATE training_notes
		    SET text = ?, updated_at = datetime('now')
		  WHERE id = ? AND user_id = ?`,
	);

	const activeConstraintsFeedbackStmt = database.prepare(
		`SELECT ${selectColumns}
		   FROM training_notes
		  WHERE user_id = ?
		    AND type IN ('constraint', 'feedback')
		    AND (until_date IS NULL OR until_date >= ?)
		  ORDER BY written_date DESC, created_at DESC, id DESC`,
	);

	const promptNarrativeStmt = database.prepare(
		`SELECT ${selectColumns}
		   FROM training_notes
		  WHERE user_id = ?
		    AND type = 'narrative'
		    AND (until_date IS NULL OR until_date >= ?)
		    AND written_date >= ?
		  ORDER BY written_date DESC, created_at DESC, id DESC
		  LIMIT ?`,
	);

	function createNote(
		userId: string,
		input: CreateTrainingNoteInput,
	): TrainingNote {
		const id = crypto.randomUUID();
		insertStmt.run(
			id,
			userId,
			input.type,
			input.text.trim(),
			input.untilDate ?? null,
			input.writtenDate ?? todayDate(),
			input.author,
			input.weekKey ?? null,
		);
		const row = getByIdStmt.get(id, userId) as TrainingNoteRow;
		return rowToNote(row);
	}

	return {
		list(userId: string): TrainingNote[] {
			return (listStmt.all(userId) as TrainingNoteRow[]).map(rowToNote);
		},

		getById(userId: string, id: string): TrainingNote | null {
			const row = getByIdStmt.get(id, userId) as TrainingNoteRow | undefined;
			return row ? rowToNote(row) : null;
		},

		create: createNote,

		update(
			userId: string,
			id: string,
			input: UpdateTrainingNoteInput,
		): TrainingNote | null {
			const existing = getByIdStmt.get(id, userId) as
				| TrainingNoteRow
				| undefined;
			if (!existing) return null;
			const nextText =
				input.text !== undefined ? input.text.trim() : existing.text;
			const nextUntil =
				input.untilDate !== undefined ? input.untilDate : existing.untilDate;
			updateStmt.run(nextText, nextUntil, input.author ?? null, id, userId);
			const row = getByIdStmt.get(id, userId) as TrainingNoteRow;
			return rowToNote(row);
		},

		delete(userId: string, id: string): boolean {
			return deleteStmt.run(id, userId).changes > 0;
		},

		/**
		 * Create or update the one narrative note for a Plan week. Never
		 * overwrites an athlete-authored note: returns null in that case.
		 */
		upsertCoachNarrative(
			userId: string,
			weekKey: string,
			text: string,
			writtenDate = todayDate(),
		): TrainingNote | null {
			return database.transaction(() => {
				const existing = getNarrativeWeekStmt.get(userId, weekKey) as
					| TrainingNoteRow
					| undefined;
				if (existing) {
					if (existing.author !== "coach") return null;
					updateNarrativeStmt.run(text.trim(), existing.id, userId);
					const row = getByIdStmt.get(existing.id, userId) as TrainingNoteRow;
					return rowToNote(row);
				}
				return createNote(userId, {
					type: "narrative",
					text,
					author: "coach",
					writtenDate,
					weekKey,
				});
			})();
		},

		/**
		 * The notes the coach prompt carries for `today`: constraints and
		 * feedback still in force, plus up to 8 weeks of narrative. Expired
		 * notes remain in the store and simply drop out here.
		 */
		listForPrompt(
			userId: string,
			today = todayDate(),
			narrativeWeeks = TRAINING_STATE_NARRATIVE_WEEKS,
		): TrainingNote[] {
			const active = (
				activeConstraintsFeedbackStmt.all(userId, today) as TrainingNoteRow[]
			).map(rowToNote);
			const cutoff = addDays(today, -narrativeWeeks * 7);
			const narrative = (
				promptNarrativeStmt.all(
					userId,
					today,
					cutoff,
					narrativeWeeks,
				) as TrainingNoteRow[]
			).map(rowToNote);
			return [...active, ...narrative];
		},
	};
}

export const trainingNotesRepo = createTrainingNotesRepo(db);
