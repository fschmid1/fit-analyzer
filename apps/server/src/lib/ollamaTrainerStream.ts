import type { ModelMessage } from "@tanstack/ai";
import {
	openProviderStream,
	type ProviderDelta,
	type ProviderStreamOptions,
	type ProviderToolCallDelta,
	providerErrorMessage,
	readLines,
	toFunctionTool,
} from "./trainerStreamEmitter.js";

/** Ollama's native chat API: newline-delimited JSON, tool calls sent whole. */

type OllamaStreamChunk = {
	/** Sent inside a stream that already started with a 200. */
	error?: unknown;
	message?: {
		content?: string;
		thinking?: string;
		tool_calls?: Array<{
			id?: string;
			function?: { name?: string; arguments?: unknown };
		}>;
	};
	done?: boolean;
	done_reason?: string;
	prompt_eval_count?: number;
	eval_count?: number;
};

/**
 * Attachment travel rule (see apps/server/CONTEXT.md): image parts ride with
 * their message as-is. Ollama wants text plus a parallel base64 `images`
 * array (no data-URI prefix).
 */
function toOllamaContent(content: ModelMessage["content"]): {
	text: string | null;
	images: string[];
} {
	if (typeof content === "string") return { text: content, images: [] };
	if (!Array.isArray(content)) return { text: null, images: [] };

	const images: string[] = [];
	const textParts: string[] = [];
	for (const part of content) {
		if (part.type === "text") {
			textParts.push(part.content);
		} else if (part.type === "image") {
			const source = part.source as
				| { type: string; value: string; mimeType?: string }
				| undefined;
			if (!source?.value) continue;
			images.push(
				source.type === "url" && source.value.startsWith("data:")
					? source.value.slice(source.value.indexOf(",") + 1)
					: source.value,
			);
		}
	}

	const text = textParts.length > 0 ? textParts.join("\n") : null;
	return { text, images };
}

function parseToolCallArgs(args: unknown): unknown {
	if (typeof args === "string") {
		try {
			return JSON.parse(args);
		} catch {
			return args;
		}
	}
	return args;
}

export function toOllamaMessages(
	systemPrompt: string,
	messages: ModelMessage[],
) {
	const mapped = messages
		.map((message) => {
			const { text, images } = toOllamaContent(message.content);
			if (text == null && !message.toolCalls && images.length === 0)
				return null;
			return {
				role: message.role,
				content: text ?? "",
				...(images.length > 0 ? { images } : {}),
				...(message.toolCalls
					? {
							tool_calls: message.toolCalls.map((tc) => ({
								...tc,
								function: {
									...tc.function,
									arguments: parseToolCallArgs(tc.function.arguments),
								},
							})),
						}
					: {}),
				...(message.role === "tool" && message.name
					? { tool_name: message.name }
					: {}),
			};
		})
		.filter((message) => message !== null);

	return [{ role: "system", content: systemPrompt }, ...mapped];
}

function normalizeToolArgs(args: unknown): string {
	if (typeof args === "string") return args;
	if (args == null) return "";
	try {
		return JSON.stringify(args);
	} catch {
		return "";
	}
}

export async function* streamOllamaDeltas(
	options: ProviderStreamOptions,
): AsyncGenerator<ProviderDelta> {
	const response = await openProviderStream(
		`${options.baseUrl}/api/chat`,
		options,
		{
			model: options.model,
			messages: toOllamaMessages(options.systemPrompt, options.messages),
			stream: true,
			...(options.tools?.length
				? { tools: options.tools.map(toFunctionTool) }
				: {}),
		},
	);

	const seenToolCallIds = new Set<string>();

	for await (const line of readLines(response)) {
		const chunk = JSON.parse(line) as OllamaStreamChunk;
		if (chunk.error) throw new Error(providerErrorMessage(chunk.error));

		const toolCalls: ProviderToolCallDelta[] = [];
		for (const call of chunk.message?.tool_calls ?? []) {
			const id = call.id ?? `tool_${crypto.randomUUID()}`;
			if (seenToolCallIds.has(id)) continue;
			seenToolCallIds.add(id);
			toolCalls.push({
				key: id,
				id,
				name: call.function?.name,
				arguments: normalizeToolArgs(call.function?.arguments),
			});
		}

		yield {
			reasoning: chunk.message?.thinking,
			text: chunk.message?.content,
			toolCalls,
		};

		if (chunk.done) {
			const promptTokens = chunk.prompt_eval_count ?? 0;
			const completionTokens = chunk.eval_count ?? 0;
			yield {
				// Ollama reports "stop" for tool calls too.
				finishReason:
					chunk.done_reason === "length"
						? "length"
						: seenToolCallIds.size > 0
							? "tool_calls"
							: "stop",
				usage: {
					promptTokens,
					completionTokens,
					totalTokens: promptTokens + completionTokens,
				},
			};
			return;
		}
	}
}
