import type { TrainingNoteType } from "@fit-analyzer/shared";

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export function isValidDateString(value: unknown): value is string {
	if (typeof value !== "string" || !DATE_RE.test(value)) return false;
	const parsed = Date.parse(`${value}T00:00:00Z`);
	if (Number.isNaN(parsed)) return false;
	return new Date(parsed).toISOString().slice(0, 10) === value;
}

export function parseUntilDate(
	raw: unknown,
): { ok: true; value: string | null | undefined } | { ok: false } {
	if (raw === undefined) return { ok: true, value: undefined };
	if (raw === null) return { ok: true, value: null };
	if (isValidDateString(raw)) return { ok: true, value: raw };
	return { ok: false };
}

export function isTrainingNoteType(value: unknown): value is TrainingNoteType {
	return (
		value === "constraint" || value === "feedback" || value === "narrative"
	);
}
