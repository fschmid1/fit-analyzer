import type { CoachModelSettings, CoachVerbosity } from "@fit-analyzer/shared";
import {
	DEFAULT_COACH_VERBOSITY,
	isCoachVerbosity,
	normalizeCoachInstructions,
} from "@fit-analyzer/shared";
import { db } from "../db.js";
import { resolveCoachModel } from "./coachModelResolution.js";
import { getOllamaModels } from "./ollamaModelCache.js";

/**
 * The coach settings: which model plays the coach, how verbose its replies are
 * (ADR-0004), and the athlete's own free-form instructions. All live on the
 * same `user_settings` row, so this module owns that row for coach concerns
 * and reads it once per lookup.
 *
 * These are per-user only — unlike the model, none has a per-thread override.
 */

interface UserSettingsRow {
	coach_model: string | null;
	coach_verbosity: string | null;
	coach_instructions: string | null;
	coach_onboarded: number | null;
}

const getSettingsStmt = db.prepare<UserSettingsRow, [string]>(
	"SELECT coach_model, coach_verbosity, coach_instructions, coach_onboarded FROM user_settings WHERE user_id = ?",
);

const upsertModelStmt = db.prepare(
	`INSERT INTO user_settings (user_id, coach_model) VALUES (?, ?)
   ON CONFLICT(user_id) DO UPDATE SET coach_model = excluded.coach_model`,
);

const upsertVerbosityStmt = db.prepare(
	`INSERT INTO user_settings (user_id, coach_verbosity) VALUES (?, ?)
   ON CONFLICT(user_id) DO UPDATE SET coach_verbosity = excluded.coach_verbosity`,
);

const upsertInstructionsStmt = db.prepare(
	`INSERT INTO user_settings (user_id, coach_instructions) VALUES (?, ?)
   ON CONFLICT(user_id) DO UPDATE SET coach_instructions = excluded.coach_instructions`,
);

const upsertOnboardedStmt = db.prepare(
	`INSERT INTO user_settings (user_id, coach_onboarded) VALUES (?, 1)
   ON CONFLICT(user_id) DO UPDATE SET coach_onboarded = 1`,
);

async function sanitizeCoachModel(
	value: string | null | undefined,
): Promise<string> {
	return resolveCoachModel(value, getOllamaModels);
}

function sanitizeCoachVerbosity(value: unknown): CoachVerbosity {
	return isCoachVerbosity(value) ? value : DEFAULT_COACH_VERBOSITY;
}

export async function getCoachModelSettings(
	userId: string,
): Promise<CoachModelSettings> {
	const row = getSettingsStmt.get(userId) ?? null;
	return {
		coachModel: await sanitizeCoachModel(row?.coach_model),
	};
}

export function getCoachVerbositySettings(userId: string): CoachVerbosity {
	const row = getSettingsStmt.get(userId) ?? null;
	return sanitizeCoachVerbosity(row?.coach_verbosity);
}

export async function updateCoachModelSettings(
	userId: string,
	input: { coachModel: string },
): Promise<CoachModelSettings> {
	upsertModelStmt.run(userId, await sanitizeCoachModel(input.coachModel));
	return getCoachModelSettings(userId);
}

export function updateCoachVerbositySettings(
	userId: string,
	verbosity: unknown,
): CoachVerbosity {
	const next = sanitizeCoachVerbosity(verbosity);
	upsertVerbosityStmt.run(userId, next);
	return next;
}

/** The athlete's own standing instructions, or an empty string when unset. */
export function getCoachInstructionsSettings(userId: string): string {
	const row = getSettingsStmt.get(userId) ?? null;
	return normalizeCoachInstructions(row?.coach_instructions);
}

export function updateCoachInstructionsSettings(
	userId: string,
	instructions: unknown,
): string {
	const next = normalizeCoachInstructions(instructions);
	upsertInstructionsStmt.run(userId, next);
	return next;
}

/** Whether the athlete has finished the one-time Coach setup. */
export function getCoachOnboardedSettings(userId: string): boolean {
	const row = getSettingsStmt.get(userId) ?? null;
	return row?.coach_onboarded === 1;
}

/** Mark the one-time Coach setup as finished. Idempotent. */
export function markCoachOnboarded(userId: string): void {
	upsertOnboardedStmt.run(userId);
}
