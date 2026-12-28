import type { TrainerMessage } from "@fit-analyzer/shared";
import type { ModelMessage } from "@tanstack/ai";
import {
	COMPACTION_MAX_CONTEXT_TOKENS,
	messageTokenLength,
	toolResultText,
} from "./compactionEngine.js";

function toModelMessages(message: TrainerMessage): ModelMessage[] {
	const { role, content, attachments = [], toolCalls = [] } = message;
	if (attachments.length > 0) {
		return [
			{
				role,
				content: [
					...(content ? [{ type: "text" as const, content }] : []),
					...attachments.map(({ id }) => ({
						type: "image" as const,
						source: {
							type: "url" as const,
							value: `/api/trainer/attachments/${id}`,
						},
					})),
				],
			},
		];
	}

	// The calls come first: the text is what the coach concluded from them.
	const messages: ModelMessage[] = [];
	if (toolCalls.length > 0) {
		messages.push({
			role: "assistant",
			content: "",
			toolCalls: toolCalls.map((call) => ({
				id: call.id,
				type: "function",
				function: {
					name: call.name,
					arguments: JSON.stringify(call.arguments),
				},
			})),
		});
		for (const call of toolCalls) {
			messages.push({
				role: "tool",
				content: toolResultText(call),
				toolCallId: call.id,
				name: call.name,
			});
		}
	}
	// A stopped run can leave only whitespace, which some providers reject.
	if (content.trim()) messages.push({ role, content });
	return messages;
}

/**
 * The stored thread as the model reads it, up to and including the question
 * being answered. Every tool call is followed by its result. A thread too long
 * for the model loses its oldest turns, always whole ones.
 */
export function toModelHistory(
	messages: TrainerMessage[],
	questionId: string,
	maxTokens = COMPACTION_MAX_CONTEXT_TOKENS,
): ModelMessage[] {
	const end = messages.findIndex((m) => m.id === questionId) + 1;
	let start = Math.max(0, end - 1);
	let tokens = 0;
	for (let i = end - 1; i >= 0; i--) {
		tokens += messageTokenLength(messages[i]);
		if (tokens > maxTokens) break;
		if (i === 0 || messages[i].role === "user") start = i;
	}
	return messages.slice(start, end).flatMap(toModelMessages);
}
