import type { CoachCheckin } from "@fit-analyzer/shared";

function excerpt(text: string, max = 240): string {
	const flat = text.replace(/\s+/g, " ").trim();
	if (flat.length <= max) return flat;
	return `${flat.slice(0, max - 1).trimEnd()}…`;
}

/**
 * Build the prefilled trainer prompt for "Discuss with coach" on a check-in.
 * It is only placed in the textarea — no coach run starts until the athlete
 * sends it.
 */
export function buildCheckinPrefillPrompt(checkin: CoachCheckin): string {
	return [
		`Let's talk about this coach check-in from ${checkin.localDate}:`,
		`"${checkin.title}"`,
		`"${excerpt(checkin.body)}"`,
		"",
		"What should I focus on next?",
	].join("\n");
}
