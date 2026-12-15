import type { ToolDefinition, ToolResult } from "@fit-analyzer/shared";
import { planWeekFor } from "@fit-analyzer/shared";
import type { ToolHandler } from "./registry.js";
import { trainingNotesRepo } from "../trainingNotesRepo.js";
import type { TrainingNotesRepo } from "../trainingNotesRepo.js";
import { getTrainingTimezone } from "../trainingTimezone.js";
import { wallClockMinute } from "../wallClock.js";

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export const recordTrainingNoteDefinition: ToolDefinition = {
	name: "record_training_note",
	description:
		"File a durable Training note about the athlete so it survives after this chat thread is gone. File feedback the athlete gives about training and constraints (injury, availability, preferences) immediately, without asking. Also use it to keep the current Plan week's narrative current when something durable happens. Profile values (FTP, max HR, zones, goal event) are not Training notes: keep asking for confirmation before update_profile or set_zones. Never overwrite athlete-written notes.",
	parameters: {
		type: "object",
		properties: {
			type: {
				type: "string",
				description: "The kind of Training note",
				enum: ["constraint", "feedback", "narrative"],
			},
			text: {
				type: "string",
				description:
					"The note text. For narrative, the running record of the current Plan week.",
			},
			untilDate: {
				type: "string",
				description:
					"Optional YYYY-MM-DD. After this date the note drops out of your prompt (it stays in the store). Use only for time-bound constraints or feedback, never for narrative notes.",
			},
		},
		required: ["type", "text"],
	},
};

function todayInTrainingTimezone(userId: string): string {
	const timezone = getTrainingTimezone(userId);
	if (timezone) {
		try {
			return wallClockMinute(new Date(), timezone).slice(0, 10);
		} catch {
			/* fall through to UTC */
		}
	}
	return new Date().toISOString().slice(0, 10);
}

function saved(): ToolResult {
	return {
		id: "",
		name: "record_training_note",
		content: "Saved",
		display: null,
	};
}

function notSaved(): ToolResult {
	return {
		id: "",
		name: "record_training_note",
		content: "Not saved",
		display: null,
	};
}

export function createRecordTrainingNoteHandler(
	repo: TrainingNotesRepo,
	todayForUser: (userId: string) => string = todayInTrainingTimezone,
): ToolHandler {
	return async (args, context) => {
		const type = args.type;
		if (type !== "constraint" && type !== "feedback" && type !== "narrative") {
			return notSaved();
		}
		const text = typeof args.text === "string" ? args.text.trim() : "";
		if (!text) return notSaved();

		const rawUntil = args.untilDate;
		let untilDate: string | null = null;
		if (rawUntil !== undefined && rawUntil !== null && rawUntil !== "") {
			if (typeof rawUntil !== "string" || !DATE_RE.test(rawUntil.trim())) {
				return notSaved();
			}
			untilDate = rawUntil.trim();
		}

		const today = todayForUser(context.userId);

		if (type === "narrative") {
			if (untilDate !== null) return notSaved();
			const weekKey = planWeekFor(today).key;
			const note = repo.upsertCoachNarrative(
				context.userId,
				weekKey,
				text,
				today,
			);
			return note ? saved() : notSaved();
		}

		repo.create(context.userId, {
			type,
			text,
			untilDate,
			author: "coach",
			writtenDate: today,
		});
		return saved();
	};
}

export const recordTrainingNoteHandler: ToolHandler =
	createRecordTrainingNoteHandler(trainingNotesRepo);
