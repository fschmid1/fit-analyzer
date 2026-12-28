import type { UIMessage } from "@tanstack/ai-react";
import type { StreamChunk } from "@tanstack/ai";
import type {
	ToolStreamChunk,
	TrainerAttachmentRef,
	TrainerMessage,
	UIToolCall,
} from "@fit-analyzer/shared";
import { isSilentToolName } from "@fit-analyzer/shared";
import { trainerAttachmentUrl } from "../../lib/api";

export function getTextContent(msg: UIMessage): string {
	return msg.parts
		.filter((p): p is Extract<typeof p, { type: "text" }> => p.type === "text")
		.map((p) => p.content)
		.join("");
}

export function getThinkingContent(msg: UIMessage): string {
	return msg.parts
		.filter(
			(p): p is Extract<typeof p, { type: "thinking" }> =>
				p.type === "thinking",
		)
		.map((p) => p.content)
		.join("");
}

// ─── Tool call helpers ────────────────────────────────────────────────────

export function isToolChunk(
	chunk: StreamChunk | ToolStreamChunk,
): chunk is ToolStreamChunk {
	return chunk.type === "TOOL_RESULT";
}

function upsertToolCall(
	toolCalls: UIToolCall[],
	next: UIToolCall,
): UIToolCall[] {
	const idx = toolCalls.findIndex((t) => t.id === next.id);
	if (idx === -1) return [...toolCalls, next];
	const copy = toolCalls.slice();
	copy[idx] = next;
	return copy;
}

export function applyToolChunks(
	toolCalls: UIToolCall[],
	chunk: ToolStreamChunk,
): UIToolCall[] {
	// Silent tools never produce a Tool card (ADR-0009).
	if (isSilentToolName(chunk.toolName)) return toolCalls;
	// TOOL_CALL_START/ARGS/END are handled inside the @tanstack/ai
	// stream processor; we just patch in the result here so the UI
	// card can flip from "executing" to "done"/"error".
	const existing = toolCalls.find((t) => t.id === chunk.toolCallId);
	const incoming: UIToolCall = {
		id: chunk.toolCallId,
		name: chunk.toolName,
		arguments: existing?.arguments ?? {},
		status: chunk.error ? "error" : "done",
		result: {
			id: chunk.toolCallId,
			name: chunk.toolName,
			content: chunk.content,
			display: chunk.display,
			error: chunk.error,
		},
	};
	return upsertToolCall(toolCalls, incoming);
}

export function getToolCallsFromParts(msg: UIMessage): UIToolCall[] {
	const toolCalls: UIToolCall[] = [];
	for (const part of msg.parts) {
		if (part.type === "tool-call") {
			if (isSilentToolName(part.name)) continue;
			toolCalls.push({
				id: part.id,
				name: part.name,
				arguments: safeParseArgs(part.arguments),
				status: !part.output
					? "executing"
					: part.output.result?.error
						? "error"
						: "done",
				result: part.output
					? {
							id: part.id,
							name: part.name,
							content: part.output?.result?.content ?? null,
							display: part.output?.result?.display ?? null,
							error: part.output?.result?.error ?? null,
						}
					: undefined,
			});
		}
	}
	return toolCalls;
}

function safeParseArgs(raw: string): Record<string, unknown> {
	try {
		return JSON.parse(raw) as Record<string, unknown>;
	} catch {
		return {};
	}
}

export function toUIMessage(m: TrainerMessage): UIMessage {
	const parts: UIMessage["parts"] = [
		{ type: "text" as const, content: m.content },
	];
	if (m.attachments && m.attachments.length > 0) {
		for (const a of m.attachments) {
			parts.push({
				type: "image" as const,
				source: {
					type: "url" as const,
					value: trainerAttachmentUrl(a.id),
				},
				// Stash the ref on the part so getAttachmentRefs can recover it
				// without re-fetching; tanstack passes `metadata` through.
				metadata: { attachment: a },
			} as UIMessage["parts"][number]);
		}
	}
	if (m.toolCalls && m.toolCalls.length > 0) {
		for (const tc of m.toolCalls) {
			if (isSilentToolName(tc.name)) continue;
			parts.push({
				type: "tool-call" as const,
				id: tc.id,
				name: tc.name,
				arguments: JSON.stringify(tc.arguments),
				state: "input-complete",
				// A stored call is over, even one whose result was never recorded.
				output: {
					type: "tool-result" as const,
					toolCallId: tc.id,
					toolName: tc.name,
					result: {
						content: tc.result?.content ?? "",
						display: tc.result?.display ?? null,
						error: tc.result?.error,
					},
					isError: !!tc.result?.error,
				},
			});
		}
	}
	return {
		id: m.id,
		role: m.role,
		parts,
		createdAt: new Date(m.createdAt),
	};
}

/** Whether a message has nothing to show: no text, thinking, image or tool call. */
export function isEmptyMessage(msg: UIMessage): boolean {
	return (
		!getTextContent(msg).trim() &&
		!getThinkingContent(msg) &&
		getAttachmentRefs(msg).length === 0 &&
		getToolCallsFromParts(msg).length === 0
	);
}

/**
 * Whether the last run ended without anything to show for it. The chat client
 * only turns "ready" with a reply, so its status alone would still say that one
 * is on its way.
 */
export function endedWithoutReply(chat: {
	messages: UIMessage[];
	status: string;
	isLoading: boolean;
}): boolean {
	const last = chat.messages.at(-1);
	if (!last || chat.isLoading || chat.status === "error") return false;
	return last.role === "user" ? chat.status !== "ready" : isEmptyMessage(last);
}

/** Extract attachment refs from a UIMessage's image parts (metadata stashed by toUIMessage). */
export function getAttachmentRefs(msg: UIMessage): TrainerAttachmentRef[] {
	const refs: TrainerAttachmentRef[] = [];
	for (const part of msg.parts) {
		if (part.type !== "image") continue;
		const meta = (part as { metadata?: { attachment?: TrainerAttachmentRef } })
			.metadata;
		if (meta?.attachment) refs.push(meta.attachment);
	}
	return refs;
}

/** Grows with everything a message shows, so a streamed reply can be followed. */
export function getContentSize(msg: UIMessage | undefined): number {
	if (!msg) return 0;
	return msg.parts.reduce(
		(size, part) =>
			size +
			1 +
			(part.type === "text" || part.type === "thinking"
				? part.content.length
				: 0),
		0,
	);
}

/**
 * The question to ask again when a message is retried: the message itself, or
 * the question a coach reply answers. Null when it is not loaded.
 */
export function findRetryQuestion(
	messages: UIMessage[],
	messageId: string,
): { question: UIMessage; kept: UIMessage[] } | null {
	const index = messages.findIndex((m) => m.id === messageId);
	for (let i = index; i >= 0; i--) {
		if (messages[i].role === "user") {
			return { question: messages[i], kept: messages.slice(0, i + 1) };
		}
	}
	return null;
}

export function formatTime(date: Date | undefined): string {
	if (!date) return "";
	const now = new Date();
	const isToday =
		date.getFullYear() === now.getFullYear() &&
		date.getMonth() === now.getMonth() &&
		date.getDate() === now.getDate();
	const time = date.toLocaleTimeString([], {
		hour: "2-digit",
		minute: "2-digit",
	});
	if (isToday) return time;
	return `${date.toLocaleDateString([], { month: "short", day: "numeric" })} · ${time}`;
}
