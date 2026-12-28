import type { ModelMessage } from "@tanstack/ai";
import {
	type FinishReason,
	openProviderStream,
	type ProviderDelta,
	type ProviderStreamOptions,
	providerErrorMessage,
	readLines,
	toFunctionTool,
} from "./trainerStreamEmitter.js";

/** OpenAI-compatible chat completions, as OpenRouter serves them. */

type OpenAiStreamChunk = {
	/** Sent inside a stream that already started with a 200. */
	error?: unknown;
	choices?: Array<{
		delta?: {
			content?: string | null;
			reasoning?: string | null;
			reasoning_content?: string | null;
			reasoning_text?: string | null;
			tool_calls?: Array<{
				index?: number;
				id?: string;
				function?: { name?: string; arguments?: string };
			}> | null;
		};
		finish_reason?: FinishReason | "error" | null;
	}>;
	usage?: {
		prompt_tokens?: number;
		completion_tokens?: number;
		total_tokens?: number;
	} | null;
};

function messageContentToString(
	content: ModelMessage["content"],
): string | null {
	if (typeof content === "string") return content;
	if (!Array.isArray(content)) return null;

	const text = content
		.filter(
			(part): part is Extract<typeof part, { type: "text" }> =>
				part.type === "text",
		)
		.map((part) => part.content)
		.join("\n");

	return text || null;
}

/**
 * Attachment travel rule (see apps/server/CONTEXT.md): image parts ride with
 * their message as-is. Map tanstack content parts to the OpenAI wire format;
 * messages with no image parts stay plain strings so tool messages and
 * legacy text keep their exact shape.
 */
function toOpenAiContent(
	content: ModelMessage["content"],
): string | Array<Record<string, unknown>> | null {
	if (typeof content === "string") return content;
	if (!Array.isArray(content)) return null;

	const hasImage = content.some((part) => part.type === "image");
	if (!hasImage) {
		return messageContentToString(content);
	}

	return content.map((part) => {
		if (part.type === "text") {
			return { type: "text", text: part.content };
		}
		if (part.type === "image") {
			const source = part.source as
				| { type: string; value: string; mimeType?: string }
				| undefined;
			if (source?.type === "url") {
				return {
					type: "image_url",
					image_url: { url: source.value },
				};
			}
			return {
				type: "image_url",
				image_url: {
					url: `data:${source?.mimeType ?? "image/jpeg"};base64,${source?.value ?? ""}`,
				},
			};
		}
		// Audio/video/document parts aren't produced by this app; degrade to text.
		return { type: "text", text: "" };
	});
}

export function toOpenAiMessages(
	systemPrompt: string,
	messages: ModelMessage[],
) {
	const mapped = messages
		.map((message) => {
			const content = toOpenAiContent(message.content);
			if (content == null && !message.toolCalls) return null;
			return {
				role: message.role,
				content,
				...(message.toolCalls ? { tool_calls: message.toolCalls } : {}),
				...(message.toolCallId ? { tool_call_id: message.toolCallId } : {}),
			};
		})
		.filter((message) => message !== null);

	return [{ role: "system", content: systemPrompt }, ...mapped];
}

export async function* streamOpenAiDeltas(
	options: ProviderStreamOptions,
): AsyncGenerator<ProviderDelta> {
	const response = await openProviderStream(
		`${options.baseUrl}/chat/completions`,
		options,
		{
			model: options.model,
			messages: toOpenAiMessages(options.systemPrompt, options.messages),
			stream: true,
			...(options.includeReasoning ? { include_reasoning: true } : {}),
			...(options.metadata ? { metadata: options.metadata } : {}),
			...(options.tools?.length
				? { tools: options.tools.map(toFunctionTool) }
				: {}),
		},
	);

	let finished = false;
	let hasToolCalls = false;

	for await (const line of readLines(response)) {
		// Everything else is SSE framing: comments, event names, ids.
		if (!line.startsWith("data:")) continue;
		const data = line.slice("data:".length).trim();
		if (!data) continue;
		if (data === "[DONE]") {
			// Some upstreams close the stream without ever giving a reason.
			if (!finished) {
				yield { finishReason: hasToolCalls ? "tool_calls" : "stop" };
			}
			return;
		}

		const chunk = JSON.parse(data) as OpenAiStreamChunk;
		const choice = chunk.choices?.[0];
		const finishReason = choice?.finish_reason;
		if (chunk.error || finishReason === "error") {
			throw new Error(providerErrorMessage(chunk.error));
		}

		const delta = choice?.delta;
		if (finishReason) finished = true;
		if (delta?.tool_calls?.length) hasToolCalls = true;

		yield {
			reasoning: options.includeReasoning
				? (delta?.reasoning ??
					delta?.reasoning_content ??
					delta?.reasoning_text ??
					undefined)
				: undefined,
			text: delta?.content ?? undefined,
			toolCalls: delta?.tool_calls?.map((call) => ({
				key: call.index ?? 0,
				id: call.id,
				name: call.function?.name,
				arguments: call.function?.arguments,
			})),
			finishReason: finishReason ?? undefined,
			usage: chunk.usage
				? {
						promptTokens: chunk.usage.prompt_tokens ?? 0,
						completionTokens: chunk.usage.completion_tokens ?? 0,
						totalTokens: chunk.usage.total_tokens ?? 0,
					}
				: undefined,
		};
	}
}
