import type { ModelMessage } from "@tanstack/ai";
import type { ToolDefinition, UIToolCall } from "@fit-analyzer/shared";
import { getCoachModelSettings } from "./coachSettings.js";
import { createRunDeadline } from "./coachRunDeadline.js";
import { getProviderConfig, type ProviderConfig } from "./providerConfig.js";
import { createTrainerToolLoop } from "./trainerToolLoop.js";
import {
	accumulateChunk,
	createLoopAccumulator,
} from "./trainerLoopAccumulator.js";

export type ServerCoachRunResult =
	| { ok: true; text: string; toolCalls: UIToolCall[] }
	| {
			ok: false;
			reason:
				| "missing_api_key"
				| "timeout"
				| "provider_error"
				| "aborted"
				| "daily_cap";
			error: string;
			/** Set when reason is missing_api_key. */
			apiKeyEnvName?: string;
	  };

export interface ServerCoachRunOptions {
	userId: string;
	systemPrompt: string;
	messages: ModelMessage[];
	tools: ToolDefinition[];
	/** Execution-time whitelist; defaults to the passed tool definitions. */
	allowedToolNames?: string[];
	maxToolRounds?: number;
	includeReasoning?: boolean;
	timeoutMs?: number;
	abortSignal?: AbortSignal;
	/**
	 * Called after the provider key is confirmed present and immediately before
	 * the model request. Return false to stop without calling the provider
	 * (used by proactive runs for the daily model-call cap).
	 */
	beforeProvider?: () => boolean;
	/** Test seam; production callers omit this to use the global coach model. */
	deps?: {
		resolveCoach?: (
			userId: string,
		) => Promise<{ model: string; providerConfig: ProviderConfig }>;
		createLoop?: typeof createTrainerToolLoop;
	};
}

/**
 * Drive one unattended coach run with the athlete's global coach model, no
 * thread override and no client stream. Shared by Plan refresh, hidden
 * Training-state filing and proactive check-ins.
 */
export async function runServerCoachRun(
	options: ServerCoachRunOptions,
): Promise<ServerCoachRunResult> {
	let model: string;
	let providerConfig: ProviderConfig;
	try {
		if (options.deps?.resolveCoach) {
			const resolved = await options.deps.resolveCoach(options.userId);
			model = resolved.model;
			providerConfig = resolved.providerConfig;
		} else {
			model = (await getCoachModelSettings(options.userId)).coachModel;
			providerConfig = await getProviderConfig(model);
		}
	} catch (error) {
		return {
			ok: false,
			reason: "provider_error",
			error: error instanceof Error ? error.message : String(error),
		};
	}

	if (!providerConfig.apiKey) {
		return {
			ok: false,
			reason: "missing_api_key",
			error: `${providerConfig.apiKeyEnvName} is not configured`,
			apiKeyEnvName: providerConfig.apiKeyEnvName,
		};
	}
	if (options.beforeProvider && !options.beforeProvider()) {
		return {
			ok: false,
			reason: "daily_cap",
			error: "Daily model-call cap reached",
		};
	}

	const deadline = createRunDeadline(options.timeoutMs, options.abortSignal);
	const accumulated = createLoopAccumulator();
	let runError: string | null = null;

	try {
		const createLoop = options.deps?.createLoop ?? createTrainerToolLoop;
		const stream = createLoop({
			baseUrl: providerConfig.baseUrl,
			apiKey: providerConfig.apiKey,
			model,
			systemPrompt: options.systemPrompt,
			messages: options.messages,
			provider: providerConfig.provider,
			includeReasoning: options.includeReasoning ?? false,
			userId: options.userId,
			tools: options.tools,
			allowedToolNames: options.allowedToolNames,
			maxToolRounds: options.maxToolRounds,
			abortSignal: deadline.signal,
		});

		for await (const chunk of stream) {
			accumulateChunk(accumulated, chunk);
			if (chunk.type === "RUN_ERROR") {
				const message = (chunk as { error?: { message?: unknown } }).error
					?.message;
				runError =
					typeof message === "string" && message.trim()
						? message
						: "Coach run failed";
			}
		}
	} catch (error) {
		if (deadline.didTimeout()) {
			return {
				ok: false,
				reason: "timeout",
				error: "Coach run timed out",
			};
		}
		if (deadline.signal.aborted) {
			return { ok: false, reason: "aborted", error: "Coach run was aborted" };
		}
		return {
			ok: false,
			reason: "provider_error",
			error: error instanceof Error ? error.message : String(error),
		};
	} finally {
		deadline.clear();
	}

	if (deadline.didTimeout()) {
		return { ok: false, reason: "timeout", error: "Coach run timed out" };
	}
	if (deadline.signal.aborted) {
		return { ok: false, reason: "aborted", error: "Coach run was aborted" };
	}
	if (runError !== null) {
		return { ok: false, reason: "provider_error", error: runError };
	}
	return {
		ok: true,
		text: accumulated.text,
		toolCalls: accumulated.toolCalls,
	};
}
