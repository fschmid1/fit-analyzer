import type { ModelMessage } from "@tanstack/ai";
import { runServerCoachRun } from "./serverCoachRun.js";
import { recordTrainingNoteDefinition } from "./tools/recordTrainingNote.js";
import { buildTrainingStateGuidance } from "./trainingStateGuidance.js";

/**
 * Shared plumbing for hidden Training state model calls (ADR-0009): always the
 * athlete's global coach model, never a thread override, with only the
 * record_training_note tool available and no reasoning or streaming to a client.
 * Routed through runServerCoachRun so a stalled provider call shares the
 * server-owned run deadline.
 */

export interface HiddenTrainingStateCallOptions {
	userId: string;
	/** Caller-specific base system prompt; Training state guidance is appended. */
	instructionPrompt: string;
	userMessage: string;
	maxToolRounds: number;
	/** Fallback message when the tool loop yields RUN_ERROR without one. */
	failureMessage: string;
	/** Optional deadline override for tests. */
	timeoutMs?: number;
	/** Trim profile-write/narrative guidance for read-only filing calls. */
	readOnly?: boolean;
	/**
	 * Called when the global coach model has no API key configured. Return to
	 * skip the call (the helper returns false), or throw to fail it.
	 */
	onMissingApiKey: (apiKeyEnvName: string) => void;
}

/** Run the hidden call. Returns true when the model call ran, false when skipped. */
export async function runHiddenTrainingStateCall(
	options: HiddenTrainingStateCallOptions,
): Promise<boolean> {
	const systemPrompt = [
		options.instructionPrompt,
		buildTrainingStateGuidance(options.userId, new Date(), {
			readOnly: options.readOnly ?? false,
		}),
	].join("\n\n");

	const messages: ModelMessage[] = [
		{
			role: "user",
			content: options.userMessage,
		},
	];

	const result = await runServerCoachRun({
		userId: options.userId,
		systemPrompt,
		messages,
		tools: [recordTrainingNoteDefinition],
		allowedToolNames: [recordTrainingNoteDefinition.name],
		maxToolRounds: options.maxToolRounds,
		includeReasoning: false,
		timeoutMs: options.timeoutMs,
	});

	if (!result.ok) {
		if (result.reason === "missing_api_key") {
			options.onMissingApiKey(result.apiKeyEnvName ?? "provider");
			return false;
		}
		throw new Error(result.error || options.failureMessage);
	}
	return true;
}
