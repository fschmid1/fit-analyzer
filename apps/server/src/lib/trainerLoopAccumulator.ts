import type { ToolStreamChunk, UIToolCall } from "@fit-analyzer/shared";

/**
 * Accumulate a trainer tool-loop stream without a client: collects the assistant
 * text and the tool calls (with their display payloads) so a caller can persist
 * the result. Used by the activity-analysis route and the unattended Plan
 * refresh — both consume createTrainerToolLoop directly rather than over SSE.
 */

export interface LoopAccumulator {
	text: string;
	toolCalls: UIToolCall[];
	/**
	 * The assistant message id every round of the run shares, or null when the
	 * run ended before the coach opened a message. Persisting under this id
	 * keeps a server-persisted reply identical to the one a connected client
	 * renders.
	 */
	messageId: string | null;
	/** Parsed tool arguments, kept until the matching TOOL_RESULT arrives. */
	pendingToolArgs: Map<string, Record<string, unknown>>;
}

export function createLoopAccumulator(): LoopAccumulator {
	return {
		text: "",
		toolCalls: [],
		messageId: null,
		pendingToolArgs: new Map(),
	};
}

/** Text delta carried by a TEXT_MESSAGE_CONTENT chunk, tolerant of shape. */
function textDelta(chunk: { delta?: unknown; content?: unknown }): string {
	if (typeof chunk.delta === "string") return chunk.delta;
	if (typeof chunk.content === "string") return chunk.content;
	return "";
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Fold one stream chunk into the accumulator. Only assistant text, the
 * assistant message id and tool calls are recorded; everything else is
 * ignored. Returns true when the chunk was recorded.
 *
 * The parameter is deliberately loose: the tool loop yields the provider's
 * StreamChunk union plus our ToolStreamChunk, and this consumer only cares
 * about a few of the member shapes.
 */
export function accumulateChunk(acc: LoopAccumulator, chunk: unknown): boolean {
	const type = (chunk as { type?: unknown }).type;
	if (type === "TEXT_MESSAGE_START") {
		const messageId = (chunk as { messageId?: unknown }).messageId;
		if (typeof messageId === "string") acc.messageId = messageId;
		return true;
	}
	if (type === "TEXT_MESSAGE_CONTENT") {
		acc.text += textDelta(chunk as { delta?: unknown; content?: unknown });
		return true;
	}
	if (type === "TOOL_CALL_END") {
		const call = chunk as {
			toolCallId: string;
			input?: unknown;
		};
		if (isRecord(call.input)) {
			acc.pendingToolArgs.set(call.toolCallId, call.input);
		}
		return true;
	}
	if (type === "TOOL_RESULT") {
		const tool = chunk as ToolStreamChunk;
		const existing = acc.toolCalls.find((t) => t.id === tool.toolCallId);
		const incoming: UIToolCall = {
			id: tool.toolCallId,
			name: tool.toolName,
			arguments: acc.pendingToolArgs.get(tool.toolCallId) ?? {},
			status: tool.error ? "error" : "done",
			result: {
				id: tool.toolCallId,
				name: tool.toolName,
				content: tool.content,
				display: tool.display,
				error: tool.error,
			},
		};
		acc.pendingToolArgs.delete(tool.toolCallId);
		const idx = acc.toolCalls.findIndex((t) => t.id === incoming.id);
		if (idx === -1) acc.toolCalls.push(incoming);
		else acc.toolCalls[idx] = incoming;
		return true;
	}
	return false;
}

/** How a coach run came to an end, from the point of view of `withSettledResult`. */
export type LoopOutcome =
	/** The coach finished its reply. */
	| { type: "finished" }
	/** The coach or a tool reported an error, or the provider stream failed. */
	| { type: "error"; message: string }
	/** The run was stopped: by the athlete, or by its deadline. */
	| { type: "aborted" };

function errorMessage(error: unknown): string {
	return error instanceof Error ? error.message : "Unknown error occurred";
}

/**
 * Drive a tool-loop stream to its end and hand the caller the accumulated
 * result exactly once, whether the coach finishes, fails or is stopped. Chunks
 * are still forwarded unchanged, so the same stream can feed the stream
 * registry while a client is attached.
 *
 * A provider failure surfaces to the client as a RUN_ERROR chunk, matching
 * what the registry would emit, so both audiences see the same outcome.
 */
export async function* withSettledResult<TChunk>(
	stream: AsyncIterable<TChunk>,
	onSettled: (result: LoopAccumulator, outcome: LoopOutcome) => void,
): AsyncGenerator<TChunk> {
	const result = createLoopAccumulator();
	let outcome: LoopOutcome = { type: "aborted" };
	try {
		for await (const chunk of stream) {
			accumulateChunk(result, chunk);
			if ((chunk as { type?: unknown }).type === "RUN_ERROR") {
				const message = (chunk as { error?: { message?: unknown } }).error
					?.message;
				outcome = {
					type: "error",
					message: typeof message === "string" ? message : "Coach run failed",
				};
			}
			yield chunk;
		}
		if (outcome.type !== "error") outcome = { type: "finished" };
	} catch (error) {
		const message = errorMessage(error);
		outcome = { type: "error", message };
		yield {
			type: "RUN_ERROR",
			timestamp: Date.now(),
			error: { message },
		} as TChunk;
	} finally {
		try {
			onSettled(result, outcome);
		} catch (error) {
			// The run is over either way; losing the reply must not mask why.
			console.error("[trainer] Failed to persist coach run result:", error);
		}
	}
}
