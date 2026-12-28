import type { ModelMessage } from "@tanstack/ai";
import { coachRunDeadline } from "./coachRunDeadline.js";
import { getCoachModelSettings } from "./coachSettings.js";
import { getProviderConfig } from "./providerConfig.js";
import { createTrainerToolLoop } from "./trainerToolLoop.js";
import { recordTrainingNoteDefinition } from "./tools/recordTrainingNote.js";
import { buildTrainingStateGuidance } from "./trainingStateGuidance.js";

/**
 * Shared plumbing for hidden Training state model calls (ADR-0009): always the
 * athlete's global coach model, never a thread override, with only the
 * record_training_note tool available and no reasoning or streaming to a client.
 */

export interface HiddenTrainingStateCallOptions {
	userId: string;
	/** Caller-specific base system prompt; Training state guidance is appended. */
	instructionPrompt: string;
	userMessage: string;
	maxToolRounds: number;
	/** Fallback message when the tool loop yields RUN_ERROR without one. */
	failureMessage: string;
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
	const model = (await getCoachModelSettings(options.userId)).coachModel;
	const providerConfig = await getProviderConfig(model);
	if (!providerConfig.apiKey) {
		options.onMissingApiKey(providerConfig.apiKeyEnvName);
		return false;
	}

	const systemPrompt = [
		options.instructionPrompt,
		buildTrainingStateGuidance(options.userId),
	].join("\n\n");

	const messages: ModelMessage[] = [
		{
			role: "user",
			content: options.userMessage,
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
		userId: options.userId,
		tools: [recordTrainingNoteDefinition],
		maxToolRounds: options.maxToolRounds,
		abortSignal: coachRunDeadline(),
	});

	for await (const chunk of stream) {
		if (chunk.type === "RUN_ERROR") {
			throw new Error(chunk.error?.message ?? options.failureMessage);
		}
	}
	return true;
}
