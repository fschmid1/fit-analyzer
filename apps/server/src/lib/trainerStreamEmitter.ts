import type { ModelMessage, StreamChunk } from "@tanstack/ai";
import type { ToolDefinition } from "@fit-analyzer/shared";

/**
 * Turns a provider's stream into the AG-UI chunks the coach run is made of.
 * The provider modules (trainerStream.ts, ollamaTrainerStream.ts) only build
 * the request and translate their wire format into `ProviderDelta`s.
 */

export type FinishReason = "stop" | "length" | "content_filter" | "tool_calls";

export interface ProviderToolCallDelta {
	/** Identifies the call within this response; fragments share a key. */
	key: string | number;
	id?: string;
	name?: string;
	/** JSON arguments, whole or as the next fragment. */
	arguments?: string;
}

export interface ProviderDelta {
	reasoning?: string;
	text?: string;
	toolCalls?: ProviderToolCallDelta[];
	/** Set once the provider says the response is complete. */
	finishReason?: FinishReason;
	usage?: {
		promptTokens: number;
		completionTokens: number;
		totalTokens: number;
	};
}

export interface ProviderStreamOptions {
	baseUrl: string;
	apiKey: string;
	model: string;
	systemPrompt: string;
	messages: ModelMessage[];
	/** OpenRouter only: Ollama models always send their reasoning. */
	includeReasoning?: boolean;
	metadata?: Record<string, unknown>;
	tools?: ToolDefinition[];
	abortSignal?: AbortSignal;
}

export async function openProviderStream(
	url: string,
	options: Pick<ProviderStreamOptions, "apiKey" | "abortSignal">,
	body: Record<string, unknown>,
): Promise<Response> {
	const response = await fetch(url, {
		method: "POST",
		headers: {
			Authorization: `Bearer ${options.apiKey}`,
			"Content-Type": "application/json",
		},
		body: JSON.stringify(body),
		signal: options.abortSignal,
	});
	if (!response.ok) {
		const errorText = await response.text().catch(() => "");
		throw new Error(
			`Stream failed: ${response.status} ${response.statusText}${errorText ? ` - ${errorText}` : ""}`,
		);
	}
	return response;
}

/** The response body's non-empty lines, including an unterminated last one. */
export async function* readLines(response: Response): AsyncGenerator<string> {
	if (!response.body) throw new Error("Stream body is not readable");
	const decoder = new TextDecoder();
	let buffer = "";
	for await (const value of response.body) {
		buffer += decoder.decode(value, { stream: true });
		const lines = buffer.split("\n");
		buffer = lines.pop() ?? "";
		for (const line of lines) {
			if (line.trim()) yield line.trim();
		}
	}
	buffer += decoder.decode();
	if (buffer.trim()) yield buffer.trim();
}

/** The message of an error object a provider sent inside a started stream. */
export function providerErrorMessage(error: unknown): string {
	if (typeof error === "string" && error) return error;
	const message = (error as { message?: unknown } | null)?.message;
	return typeof message === "string" && message
		? message
		: "The model provider reported an error";
}

export function toFunctionTool(tool: ToolDefinition) {
	return {
		type: "function" as const,
		function: {
			name: tool.name,
			description: tool.description,
			parameters: tool.parameters,
		},
	};
}

function parseToolArgs(raw: string): Record<string, unknown> | null {
	if (!raw.trim()) return {};
	try {
		const parsed: unknown = JSON.parse(raw);
		return parsed && typeof parsed === "object"
			? (parsed as Record<string, unknown>)
			: null;
	} catch {
		return null;
	}
}

/**
 * Emit one provider response. Throws when the stream ends before the provider
 * said it was complete, so a dropped connection never passes for a finished
 * reply. Text and reasoning chunks carry only their delta: the run's chunks are
 * all kept for replay, and repeating the text so far would make them quadratic.
 */
export async function* emitProviderStream(
	deltas: AsyncIterable<ProviderDelta>,
	run: { model: string; runId: string; messageId: string; threadId?: string },
): AsyncGenerator<StreamChunk> {
	const { model, runId, messageId } = run;
	const stepId = crypto.randomUUID();
	let stepStarted = false;
	let finishReason: FinishReason | undefined;
	let usage: ProviderDelta["usage"];
	const toolCalls = new Map<
		string | number,
		{ id: string; name: string; arguments: string }
	>();

	yield {
		type: "RUN_STARTED",
		runId,
		threadId: run.threadId,
		model,
		timestamp: Date.now(),
	};

	// Emit TEXT_MESSAGE_START immediately so the tanstack processor creates
	// the assistant message with our ID before any STEP_FINISHED or other
	// events arrive (otherwise thinking gets its own separate message).
	yield {
		type: "TEXT_MESSAGE_START",
		messageId,
		role: "assistant",
		model,
		timestamp: Date.now(),
	};

	for await (const delta of deltas) {
		if (delta.reasoning) {
			if (!stepStarted) {
				stepStarted = true;
				yield {
					type: "STEP_STARTED",
					stepId,
					stepType: "thinking",
					model,
					timestamp: Date.now(),
				};
			}
			yield {
				type: "STEP_FINISHED",
				stepId,
				delta: delta.reasoning,
				model,
				timestamp: Date.now(),
			};
		}

		if (delta.text) {
			yield {
				type: "TEXT_MESSAGE_CONTENT",
				messageId,
				delta: delta.text,
				model,
				timestamp: Date.now(),
			};
		}

		for (const fragment of delta.toolCalls ?? []) {
			let call = toolCalls.get(fragment.key);
			if (!call) {
				call = {
					id: fragment.id || `tool_${crypto.randomUUID()}`,
					name: fragment.name ?? "",
					arguments: "",
				};
				toolCalls.set(fragment.key, call);
				yield {
					type: "TOOL_CALL_START",
					toolCallId: call.id,
					toolName: call.name,
					timestamp: Date.now(),
				};
			}
			if (fragment.name) call.name = fragment.name;
			if (fragment.arguments) {
				call.arguments += fragment.arguments;
				yield {
					type: "TOOL_CALL_ARGS",
					toolCallId: call.id,
					delta: fragment.arguments,
					timestamp: Date.now(),
				};
			}
		}

		finishReason = delta.finishReason ?? finishReason;
		usage = delta.usage ?? usage;
	}

	if (!finishReason) {
		throw new Error("The model's reply was cut off before it finished");
	}

	for (const call of toolCalls.values()) {
		yield {
			type: "TOOL_CALL_END",
			toolCallId: call.id,
			toolName: call.name,
			input: parseToolArgs(call.arguments),
			timestamp: Date.now(),
		};
	}

	if (finishReason !== "tool_calls") {
		yield {
			type: "TEXT_MESSAGE_END",
			messageId,
			model,
			timestamp: Date.now(),
		};
	}

	yield {
		type: "RUN_FINISHED",
		runId,
		finishReason,
		usage,
		model,
		timestamp: Date.now(),
	};
}
