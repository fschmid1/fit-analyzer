import type { TrainingNote } from "@fit-analyzer/shared";
import {
	TRAINING_STATE_NARRATIVE_WEEKS,
	trainingNotesRepo,
} from "./trainingNotesRepo.js";
import { todayInTrainingTimezone } from "./trainingToday.js";

/**
 * The Training state block (ADR-0009). Appended after the fixed base prompt
 * (like the plan guidance) so the cacheable prefix is unaffected even though
 * Training state changes whenever a note is filed.
 */

function formatNoteLine(note: TrainingNote): string {
	const bits = [`[${note.writtenDate}`];
	if (note.untilDate) bits.push(`, until ${note.untilDate}`);
	bits.push("]");
	const author = note.author === "athlete" ? " (athlete-written)" : "";
	return `- ${bits.join("")}${author} ${note.text}`;
}

export interface TrainingStateGuidanceOptions {
	/**
	 * Proactive / hidden runs are read-only: omit profile/zone write-tool
	 * references and keep only the silent note-filing rules.
	 */
	readOnly?: boolean;
}

/** Pure formatter for the Training state prompt block. */
export function formatTrainingStateGuidance(
	notes: TrainingNote[],
	options: TrainingStateGuidanceOptions = {},
): string {
	const constraints = notes.filter((n) => n.type === "constraint");
	const feedback = notes.filter((n) => n.type === "feedback");
	const narrative = notes.filter((n) => n.type === "narrative");

	const list = (items: TrainingNote[]) =>
		items.length > 0 ? items.map(formatNoteLine) : ["- (none)"];

	return [
		"## Training state",
		`What you know about this athlete from earlier conversations. Constraints and feedback below are still in force; the narrative covers the last ${TRAINING_STATE_NARRATIVE_WEEKS} weeks.`,
		"### Constraints",
		...list(constraints),
		"### Feedback",
		...list(feedback),
		"### Narrative",
		...list(
			narrative.map((note) =>
				note.weekKey
					? { ...note, text: `${note.weekKey}: ${note.text}` }
					: note,
			),
		),
		"",
		"### Filing Training state",
		...(options.readOnly
			? [
					"- File durable feedback or constraints with record_training_note only when genuinely new; never duplicate existing Training state. Use type feedback or constraint, and set untilDate only when time-bound.",
					"- record_training_note is silent: it creates no Tool card and its result only says whether the note was saved. Never mention filing a note in your reply.",
					"- Never overwrite athlete-written notes; they are marked above.",
				]
			: [
					"- File feedback and constraints without asking: when the athlete gives feedback about training or states a constraint, call record_training_note in the same turn as your reply. Use type feedback or constraint, and set untilDate only for time-bound feedback or constraints (never for narrative).",
					"- Keep the current Plan week's narrative current with record_training_note (type narrative) when something durable happens during the week. Narrative notes cannot be time-bound: do not set untilDate on them.",
					"- Profile values (FTP, zones, goal event) are not Training notes: keep asking for confirmation before update_profile, set_zones or reset_zones.",
					"- record_training_note is silent: it creates no Tool card and its result only says whether the note was saved. Never mention filing a note in your reply.",
					"- Never overwrite athlete-written notes; they are marked above.",
				]),
	].join("\n");
}

/** Build the Training state block for a user, with expired notes dropped. */
export function buildTrainingStateGuidance(
	userId: string,
	now = new Date(),
	options: TrainingStateGuidanceOptions = {},
): string {
	const today = todayInTrainingTimezone(userId, now);
	const notes = trainingNotesRepo.listForPrompt(userId, today);
	return formatTrainingStateGuidance(notes, options);
}
