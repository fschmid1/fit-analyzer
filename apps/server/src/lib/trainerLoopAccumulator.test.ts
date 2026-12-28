import { describe, expect, it, mock } from "bun:test";
import {
	accumulateChunk,
	createLoopAccumulator,
	withSettledResult,
	type LoopOutcome,
} from "./trainerLoopAccumulator.js";

function textDelta(delta: string) {
	return { type: "TEXT_MESSAGE_CONTENT", delta };
}

async function collect<T>(stream: AsyncIterable<T>): Promise<T[]> {
	const chunks: T[] = [];
	for await (const chunk of stream) chunks.push(chunk);
	return chunks;
}

describe("accumulateChunk", () => {
	it("records the assistant message id the run opened", () => {
		const acc = createLoopAccumulator();

		accumulateChunk(acc, { type: "TEXT_MESSAGE_START", messageId: "msg-1" });

		expect(acc.messageId).toBe("msg-1");
	});

	it("keeps a tool call's parsed arguments for an unattended run", () => {
		const acc = createLoopAccumulator();

		accumulateChunk(acc, {
			type: "TOOL_CALL_END",
			toolCallId: "call-1",
			toolName: "zone_analysis",
			input: { activityId: "ride-1" },
		});
		accumulateChunk(acc, {
			type: "TOOL_RESULT",
			toolCallId: "call-1",
			toolName: "zone_analysis",
			content: "zones",
		});

		expect(acc.toolCalls).toHaveLength(1);
		expect(acc.toolCalls[0]?.arguments).toEqual({ activityId: "ride-1" });
		expect(acc.toolCalls[0]?.status).toBe("done");
		expect(acc.pendingToolArgs.size).toBe(0);
	});

	it("falls back to empty arguments when the provider sent none", () => {
		const acc = createLoopAccumulator();

		accumulateChunk(acc, {
			type: "TOOL_RESULT",
			toolCallId: "call-1",
			toolName: "zone_analysis",
			error: "boom",
		});

		expect(acc.toolCalls[0]).toMatchObject({
			arguments: {},
			status: "error",
		});
	});
});

describe("withSettledResult", () => {
	it("hands over the accumulated reply when the coach finishes", async () => {
		const settled = mock(
			(_result: unknown, outcome: LoopOutcome) => outcome.type,
		);
		const source = (async function* () {
			yield { type: "TEXT_MESSAGE_START", messageId: "msg-1" };
			yield textDelta("Hello");
			yield textDelta(" there");
		})();

		const chunks = await collect(withSettledResult(source, settled));

		expect(chunks).toHaveLength(3);
		expect(settled).toHaveBeenCalledTimes(1);
		const [result, outcome] = settled.mock.calls[0] as [
			{ text: string; messageId: string },
			LoopOutcome,
		];
		expect(outcome).toEqual({ type: "finished" });
		expect(result.text).toBe("Hello there");
		expect(result.messageId).toBe("msg-1");
	});

	it("reports the coach's own error message as the outcome", async () => {
		const settled = mock(
			(_result: unknown, outcome: LoopOutcome) => outcome.type,
		);
		const source = (async function* () {
			yield textDelta("partial");
			yield {
				type: "RUN_ERROR",
				error: { message: "Provider requested tool_calls without payload" },
			};
		})();

		await collect(withSettledResult(source, settled));

		expect(settled.mock.calls[0]?.[1]).toEqual({
			type: "error",
			message: "Provider requested tool_calls without payload",
		});
	});

	it("turns a thrown provider failure into a RUN_ERROR the client sees", async () => {
		const settled = mock(
			(_result: unknown, outcome: LoopOutcome) => outcome.type,
		);
		const source = (async function* () {
			yield textDelta("partial");
			throw new Error("Stream failed: 502");
		})();

		const chunks = await collect(withSettledResult(source, settled));

		expect(chunks.at(-1)).toMatchObject({
			type: "RUN_ERROR",
			error: { message: "Stream failed: 502" },
		});
		expect(settled.mock.calls[0]?.[1]).toEqual({
			type: "error",
			message: "Stream failed: 502",
		});
	});

	it("settles as aborted when the run's signal fires", async () => {
		const settled = mock(
			(_result: unknown, outcome: LoopOutcome) => outcome.type,
		);
		const source = (async function* () {
			yield textDelta("partial");
			AbortSignal.abort().throwIfAborted();
		})();

		await collect(withSettledResult(source, settled));

		expect(settled.mock.calls[0]?.[1]).toEqual({ type: "aborted" });
	});

	it("still settles, as aborted, when the consumer walks away mid-run", async () => {
		const settled = mock(
			(_result: unknown, outcome: LoopOutcome) => outcome.type,
		);
		let closed = false;
		const source = (async function* () {
			try {
				yield textDelta("partial");
				yield textDelta(" more");
			} finally {
				closed = true;
			}
		})();

		const wrapped = withSettledResult(source, settled);
		await wrapped.next();
		await wrapped.next();
		await wrapped.return(undefined);

		expect(closed).toBe(true);
		expect(settled).toHaveBeenCalledTimes(1);
		expect(settled.mock.calls[0]?.[1]).toEqual({ type: "aborted" });
	});

	it("settles exactly once even when persisting the result throws", async () => {
		const consoleError = mock(() => {});
		const original = console.error;
		console.error = consoleError;
		try {
			const source = async function* () {
				yield textDelta("reply");
			};
			await collect(
				withSettledResult(source(), () => {
					throw new Error("database is locked");
				}),
			);
			expect(consoleError).toHaveBeenCalledTimes(1);
		} finally {
			console.error = original;
		}
	});
});
