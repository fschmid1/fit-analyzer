import type { ModelMessage, StreamChunk, ToolCall } from "@tanstack/ai";
import type { ToolDefinition, ToolStreamChunk } from "@fit-analyzer/shared";
import { isSilentToolName } from "@fit-analyzer/shared";
import { executeTool, getToolDefinitions } from "./tools/registry.js";
import type { ToolHandlerContext } from "./tools/registry.js";
import { streamOllamaDeltas } from "./ollamaTrainerStream.js";
import { streamOpenAiDeltas } from "./trainerStream.js";
import {
	emitProviderStream,
	type FinishReason,
	type ProviderStreamOptions,
} from "./trainerStreamEmitter.js";

const DEFAULT_MAX_TOOL_ROUNDS = 10;

export interface TrainerToolLoopOptions extends ProviderStreamOptions {
	provider: "openrouter" | "ollama-cloud";
	threadId?: string;
	userId: string;
	tools?: ToolDefinition[];
	/**
	 * Execution-time tool whitelist. Defaults to the names in `tools` (or all
	 * registry tools when `tools` is omitted). A model-supplied name outside
	 * this set is rejected before executeTool is called.
	 */
	allowedToolNames?: string[];
	maxToolRounds?: number;
}

type YieldedChunk = StreamChunk | ToolStreamChunk;

interface ToolCallObservation {
	id: string;
	name: string;
	arguments: Record<string, unknown>;
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function assistantToolCallMessage(
	observations: ToolCallObservation[],
): ModelMessage {
	const toolCalls: ToolCall[] = observations.map((o) => ({
		id: o.id,
		type: "function",
		function: {
			name: o.name,
			arguments: JSON.stringify(o.arguments),
		},
	}));
	return {
		role: "assistant",
		content: "",
		toolCalls,
	};
}

/**
 * Keeps the text of successive rounds apart: each round is a separate provider
 * reply, but all of them land in one message, where "Let me check." followed by
 * "## Overview" would otherwise read as one line. Returns the delta to emit,
 * empty when there is nothing to emit yet.
 */
function createRoundJoiner() {
	let tail = "";
	let atRoundStart = true;
	return {
		startRound() {
			atRoundStart = true;
		},
		next(delta: string): string {
			let out = delta;
			if (atRoundStart && tail) {
				const text = delta.trimStart();
				if (!text) return "";
				const separator = tail.endsWith("\n\n")
					? ""
					: tail.endsWith("\n")
						? "\n"
						: "\n\n";
				out = separator + text;
			}
			atRoundStart = false;
			tail = (tail + out).slice(-2);
			return out;
		},
	};
}

/** Settle with `promise`, or reject as soon as `signal` aborts. */
async function untilAborted<T>(
	promise: Promise<T>,
	signal: AbortSignal | undefined,
): Promise<T> {
	if (!signal) return promise;
	signal.throwIfAborted();
	const aborted = Promise.withResolvers<never>();
	const onAbort = () => aborted.reject(signal.reason);
	signal.addEventListener("abort", onAbort, { once: true });
	try {
		return await Promise.race([promise, aborted.promise]);
	} finally {
		signal.removeEventListener("abort", onAbort);
	}
}

/**
 * Run the coach until it stops asking for tools. Throws when a provider stream
 * fails or the run is aborted; `withSettledResult` turns that into the
 * RUN_ERROR a client sees.
 */
export async function* createTrainerToolLoop(
	options: TrainerToolLoopOptions,
): AsyncGenerator<YieldedChunk> {
	const maxRounds =
		options.maxToolRounds && options.maxToolRounds > 0
			? options.maxToolRounds
			: DEFAULT_MAX_TOOL_ROUNDS;
	const { abortSignal } = options;
	const allTools = options.tools ?? getToolDefinitions();
	const allowedToolNames = new Set(
		options.allowedToolNames ?? allTools.map((t) => t.name),
	);
	const tools = allTools.filter((t) => allowedToolNames.has(t.name));
	const messages: ModelMessage[] = [...options.messages];
	const streamDeltas =
		options.provider === "ollama-cloud"
			? streamOllamaDeltas
			: streamOpenAiDeltas;
	const joiner = createRoundJoiner();

	// All rounds share one messageId so the tanstack processor keeps everything
	// in one assistant message, and one runId so the client sees one logical run
	// envelope. RUN_FINISHED is suppressed for tool_calls rounds and only
	// emitted once at the very end.
	const run = {
		model: options.model,
		threadId: options.threadId,
		messageId: crypto.randomUUID(),
		runId: crypto.randomUUID(),
	};

	for (let round = 0; round <= maxRounds; round++) {
		abortSignal?.throwIfAborted();
		joiner.startRound();

		let finishReason: FinishReason | null = null;
		const toolCalls = new Map<string, ToolCallObservation>();
		const silentToolCallIds = new Set<string>();

		for await (const chunk of emitProviderStream(
			streamDeltas({ ...options, messages, tools }),
			run,
		)) {
			switch (chunk.type) {
				case "RUN_STARTED":
					if (round > 0) continue;
					break;
				case "TEXT_MESSAGE_CONTENT": {
					const delta = joiner.next(chunk.delta);
					if (delta) yield { ...chunk, delta };
					continue;
				}
				case "TOOL_CALL_START":
					if (isSilentToolName(chunk.toolName)) {
						silentToolCallIds.add(chunk.toolCallId);
						continue;
					}
					break;
				case "TOOL_CALL_ARGS":
					if (silentToolCallIds.has(chunk.toolCallId)) continue;
					break;
				case "TOOL_CALL_END":
					toolCalls.set(chunk.toolCallId, {
						id: chunk.toolCallId,
						name: chunk.toolName,
						arguments: isRecord(chunk.input) ? chunk.input : {},
					});
					if (isSilentToolName(chunk.toolName)) continue;
					break;
				case "RUN_FINISHED":
					finishReason = chunk.finishReason;
					if (finishReason === "tool_calls") continue;
					break;
			}
			yield chunk;
		}

		// The provider stream already emitted RUN_FINISHED, so we're done.
		if (finishReason !== "tool_calls") return;

		if (toolCalls.size === 0) {
			// Provider reported tool_calls without any payload — bail out to
			// avoid an infinite loop.
			yield {
				type: "RUN_ERROR",
				runId: run.runId,
				error: { message: "Provider requested tool_calls without payload" },
				timestamp: Date.now(),
			};
			return;
		}

		messages.push(assistantToolCallMessage([...toolCalls.values()]));

		// Execute each tool sequentially and append tool-result messages.
		for (const call of toolCalls.values()) {
			const toolContext: ToolHandlerContext = {
				userId: options.userId,
				threadId: options.threadId,
			};
			const allowed = allowedToolNames.has(call.name);
			const toolResult = allowed
				? await untilAborted(
						executeTool(call.name, call.arguments, toolContext),
						abortSignal,
					)
				: {
						id: "",
						name: call.name,
						content: "",
						display: null,
						error: `Tool not allowed: ${call.name}`,
					};

			if (!allowed || !isSilentToolName(call.name)) {
				yield {
					type: "TOOL_RESULT",
					toolCallId: call.id,
					toolName: call.name,
					content: toolResult.content,
					display: toolResult.display,
					error: toolResult.error,
					timestamp: Date.now(),
				} satisfies ToolStreamChunk;
			}

			messages.push({
				role: "tool",
				content: toolResult.error
					? `Error: ${toolResult.error}`
					: toolResult.content,
				toolCallId: call.id,
				name: call.name,
			});
		}

		if (round === maxRounds) {
			// Safety: hit the round limit; stop looping and surface the
			// error to the client.
			yield {
				type: "RUN_ERROR",
				runId: run.runId,
				error: {
					message: `Tool loop exceeded ${maxRounds} rounds; aborting`,
				},
				timestamp: Date.now(),
			};
			return;
		}
	}
}
