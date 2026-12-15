import type { ModelMessage } from "@tanstack/ai";
import { getCoachModelSettings } from "./coachSettings.js";
import { getProviderConfig } from "./providerConfig.js";
import { createTrainerToolLoop } from "./trainerToolLoop.js";
import { recordTrainingNoteDefinition } from "./tools/recordTrainingNote.js";
import { buildTrainingStateGuidance } from "./trainingStateGuidance.js";

/**
 * Hidden Training-state filing after a single-Activity analysis (ADR-0008).
 * The analysis keeps its fixed section contract; instead of a tool loop around
 * it, a second model call reads the finished report and files durable feedback
 * or constraints through record_training_note. It uses the athlete's global
 * coach model, is never streamed to a client, and is only started when the
 * report has a feedback-bearing section.
 */

const FILING_SYSTEM_PROMPT = [
	"You are filing Training state after a single-activity analysis. The athlete never sees this call.",
	"Review the analysis report and call record_training_note for each durable item worth remembering after this conversation: feedback about the athlete's training, or a constraint. Use type feedback or constraint, and set untilDate only when the item is time-bound.",
	"Do not file generic ride metrics, one-off observations, or anything already present in Training state.",
	"If there is nothing durable to file, call no tools.",
	"Never overwrite athlete-written notes.",
	"Reply with at most the word 'done'.",
].join("\n");

/**
 * Whether the report has anything the hidden filing call could act on. The
 * fixed analysis sections that carry coaching feedback are Highlights and
 * Suggestions; an empty report or empty sections skip the extra model call.
 */
export function hasFilingCandidate(report: string): boolean {
	if (!report.trim()) return false;
	const sectionRe = /^##\s+(Highlights|Suggestions)\s*$/gim;
	const matches = [...report.matchAll(sectionRe)];
	if (matches.length === 0) return false;
	for (const match of matches) {
		const start = (match.index ?? 0) + match[0].length;
		const rest = report.slice(start);
		const nextHeading = rest.search(/^##\s+/m);
		const body = nextHeading === -1 ? rest : rest.slice(0, nextHeading);
		if (body.replace(/[-*\s]/g, "").length > 0) return true;
	}
	return false;
}

/**
 * Run the hidden filing call for a completed analysis report. Returns true
 * when the model call ran. Throws on provider failures; the caller logs and
 * continues (the analysis is already persisted).
 */
export async function fileAnalysisTrainingNotes(
	userId: string,
	activityId: string,
	report: string,
): Promise<boolean> {
	if (!hasFilingCandidate(report)) return false;

	// Always the athlete's global coach model — never a thread override.
	const model = (await getCoachModelSettings(userId)).coachModel;
	const providerConfig = await getProviderConfig(model);
	if (!providerConfig.apiKey) {
		console.warn(
			`[analyze] Skipping Training-state filing for ${activityId}: ${providerConfig.apiKeyEnvName} is not configured`,
		);
		return false;
	}

	const systemPrompt = [
		FILING_SYSTEM_PROMPT,
		buildTrainingStateGuidance(userId),
	].join("\n\n");

	const messages: ModelMessage[] = [
		{
			role: "user",
			content: [
				`Activity ID: ${activityId}`,
				"The analysis report for this ride follows.",
				"",
				report.trim(),
			].join("\n"),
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
		maxToolRounds: 2,
	});

	for await (const chunk of stream) {
		if (chunk.type === "RUN_ERROR") {
			throw new Error(chunk.error?.message ?? "Training-state filing failed");
		}
	}
	return true;
}
