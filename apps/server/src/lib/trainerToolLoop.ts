import type { ModelMessage, StreamChunk, ToolCall } from "@tanstack/ai";
import type { ToolDefinition, ToolStreamChunk } from "@fit-analyzer/shared";
import { isSilentToolName } from "@fit-analyzer/shared";
import { executeTool, getToolDefinitions } from "./tools/registry.js";
import type { ToolHandlerContext } from "./tools/registry.js";
import { createOllamaTrainerStream } from "./ollamaTrainerStream.js";
import { createTrainerStream } from "./trainerStream.js";

const DEFAULT_MAX_TOOL_ROUNDS = 10;

export interface TrainerToolLoopOptions {
	baseUrl: string;
	apiKey: string;
	model: string;
	systemPrompt: string;
	messages: ModelMessage[];
	provider: "openrouter" | "ollama-cloud";
	includeReasoning?: boolean;
	metadata?: Record<string, unknown>;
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
	abortSignal?: AbortSignal;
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

function normalizeArgs(input: unknown): Record<string, unknown> | null {
	if (isRecord(input)) return input;
	if (typeof input === "string") {
		const trimmed = input.trim();
		if (!trimmed) return {};
		try {
			const parsed = JSON.parse(trimmed);
			return isRecord(parsed) ? parsed : null;
		} catch {
			return null;
		}
	}
	return null;
}

function appendAssistantToolCallMessage(
	messages: ModelMessage[],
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

export async function* createTrainerToolLoop(
	options: TrainerToolLoopOptions,
): AsyncGenerator<YieldedChunk> {
	const maxRounds =
		options.maxToolRounds && options.maxToolRounds > 0
			? options.maxToolRounds
			: DEFAULT_MAX_TOOL_ROUNDS;
	const allTools = options.tools ?? getToolDefinitions();
	const allowedToolNames = new Set(
		options.allowedToolNames ?? allTools.map((t) => t.name),
	);
	const tools = allTools.filter((t) => allowedToolNames.has(t.name));
	const messages: ModelMessage[] = [...options.messages];

	// Generate a single messageId that all rounds share so the tanstack
	// processor keeps everything in one assistant message.
	const sharedMessageId = crypto.randomUUID();
	// Generate a single runId so the client sees one logical run envelope
	// across all tool-call rounds. RUN_FINISHED is suppressed for tool_calls
	// rounds and only emitted once at the very end.
	const sharedRunId = crypto.randomUUID();

	for (let round = 0; round <= maxRounds; round++) {
		if (options.abortSignal?.aborted) return;
		const isFirstRound = round === 0;
		const observations: ToolCallObservation[] = [];

		const stream =
			options.provider === "ollama-cloud"
				? createOllamaTrainerStream({
						baseUrl: options.baseUrl,
						apiKey: options.apiKey,
						model: options.model,
						systemPrompt: options.systemPrompt,
						messages,
						threadId: options.threadId,
						tools: tools.length > 0 ? tools : undefined,
						messageId: sharedMessageId,
						runId: sharedRunId,
						abortSignal: options.abortSignal,
					})
				: createTrainerStream({
						baseUrl: options.baseUrl,
						apiKey: options.apiKey,
						model: options.model,
						systemPrompt: options.systemPrompt,
						messages,
						includeReasoning: options.includeReasoning,
						metadata: options.metadata,
						threadId: options.threadId,
						tools: tools.length > 0 ? tools : undefined,
						messageId: sharedMessageId,
						runId: sharedRunId,
						abortSignal: options.abortSignal,
					});

		let finishReason:
			| "stop"
			| "length"
			| "content_filter"
			| "tool_calls"
			| null = "stop";
		let textStarted = false;
		let textEnded = false;
		const partialToolCalls = new Map<string, ToolCallObservation>();
		const silentToolCallIds = new Set<string>();

		for await (const chunk of stream) {
			if (!isFirstRound && chunk.type === "RUN_STARTED") {
				// Suppress repeated RUN_STARTED on continuation rounds so the
				// client only sees a single logical run envelope.
				continue;
			}

			if (chunk.type === "TOOL_CALL_START") {
				const args = normalizeArgs((chunk as { input?: unknown }).input);
				partialToolCalls.set(chunk.toolCallId, {
					id: chunk.toolCallId,
					name: chunk.toolName,
					arguments: args ?? {},
				});
				if (isSilentToolName(chunk.toolName)) {
					silentToolCallIds.add(chunk.toolCallId);
					continue;
				}
			}

			if (chunk.type === "TOOL_CALL_ARGS") {
				if (silentToolCallIds.has(chunk.toolCallId)) continue;
			}

			if (chunk.type === "TOOL_CALL_END") {
				const args = normalizeArgs((chunk as { input?: unknown }).input);
				partialToolCalls.set(chunk.toolCallId, {
					id: chunk.toolCallId,
					name: chunk.toolName,
					arguments: args ?? {},
				});
				if (isSilentToolName(chunk.toolName)) {
					silentToolCallIds.add(chunk.toolCallId);
					continue;
				}
			}

			if (chunk.type === "RUN_FINISHED") {
				finishReason = chunk.finishReason;
				if (finishReason === "tool_calls") {
					continue;
				}
			}

			if (chunk.type === "TEXT_MESSAGE_START") {
				textStarted = true;
			}

			if (chunk.type === "TEXT_MESSAGE_END") {
				textEnded = true;
			}

			yield chunk;
		}

		// If the stream ended in a text turn without sending TEXT_MESSAGE_END,
		// emit one so the client sees a well-formed envelope.
		if (textStarted && !textEnded && finishReason === "stop") {
			yield {
				type: "TEXT_MESSAGE_END",
				messageId: "loop-close",
				model: options.model,
				timestamp: Date.now(),
			};
		}

		if (finishReason !== "tool_calls") {
			// Plain stop/length/content_filter — the inner stream already
			// emitted RUN_FINISHED, so we're done.
			return;
		}

		// Preserve order of tool calls as they appeared in the stream.
		const ordered: ToolCallObservation[] = [];
		const seen = new Set<string>();
		for (const obs of partialToolCalls.values()) {
			if (!seen.has(obs.id)) {
				seen.add(obs.id);
				ordered.push(obs);
			}
		}
		observations.push(...ordered);

		if (observations.length === 0) {
			// Provider reported tool_calls finish reason without any
			// TOOL_CALL_END — bail out to avoid an infinite loop.
			yield {
				type: "RUN_ERROR",
				runId: sharedRunId,
				error: { message: "Provider requested tool_calls without payload" },
				timestamp: Date.now(),
			};
			return;
		}

		// Append the assistant message that contained the tool calls.
		messages.push(appendAssistantToolCallMessage(messages, observations));

		// Execute each tool sequentially and append tool-result messages.
		for (const obs of observations) {
			if (options.abortSignal?.aborted) return;
			const toolContext: ToolHandlerContext = {
				userId: options.userId,
				threadId: options.threadId,
			};
			const allowed = allowedToolNames.has(obs.name);
			const toolResult = allowed
				? await executeTool(obs.name, obs.arguments, toolContext)
				: {
						id: "",
						name: obs.name,
						content: "",
						display: null,
						error: `Tool not allowed: ${obs.name}`,
					};

			if (!allowed || !isSilentToolName(obs.name)) {
				yield {
					type: "TOOL_RESULT",
					toolCallId: obs.id,
					toolName: obs.name,
					content: toolResult.content,
					display: toolResult.display,
					error: toolResult.error,
					timestamp: Date.now(),
				} satisfies ToolStreamChunk;
			}

			const content = toolResult.error
				? `Error: ${toolResult.error}`
				: toolResult.content;
			messages.push({
				role: "tool",
				content,
				toolCallId: obs.id,
				name: obs.name,
			});
		}

		if (round === maxRounds) {
			// Safety: hit the round limit; stop looping and surface the
			// error to the client.
			yield {
				type: "RUN_ERROR",
				runId: sharedRunId,
				error: {
					message: `Tool loop exceeded ${maxRounds} rounds; aborting`,
				},
				timestamp: Date.now(),
			};
			return;
		}
	}
}
