import { describe, expect, it } from "bun:test";
import type { ProducerFactory } from "./trainerStreamRegistry.js";
import {
	cancelTrainerStream,
	createTrainerStreamConsumer,
	findActiveTrainerStreamId,
	startTrainerStreamProducer,
} from "./trainerStreamRegistry.js";

const USER = "user-1";

type ProducerChunk = ReturnType<ProducerFactory> extends AsyncIterable<infer T>
	? T
	: never;

/** A producer the test feeds by hand, so it can outlive several clients. */
function manualProducer() {
	const queue: Array<ProducerChunk | null> = [];
	let release: (() => void) | null = null;
	const stream = (async function* () {
		while (true) {
			if (queue.length === 0) {
				await new Promise<void>((resolve) => {
					release = resolve;
				});
				continue;
			}
			const chunk = queue.shift();
			if (chunk === null) return;
			yield chunk;
		}
	})();
	return {
		// The registry only inspects RUN_STARTED / RUN_FINISHED, so plain
		// objects stand in for real stream chunks.
		stream: stream as AsyncGenerator<ProducerChunk>,
		push: (chunk: ProducerChunk) => {
			queue.push(chunk);
			release?.();
			release = null;
		},
		close: () => {
			queue.push(null);
			release?.();
			release = null;
		},
	};
}

/** Let queued microtasks and notifications run before the next step. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 5));

async function readAll(stream: ReadableStream<string>): Promise<string> {
	const reader = stream.getReader();
	let out = "";
	while (true) {
		const { done, value } = await reader.read();
		if (done) break;
		out += value;
	}
	return out;
}

describe("trainerStreamRegistry", () => {
	it("keeps producing after the client detaches, and replays everything for the next one", async () => {
		const producer = manualProducer();
		startTrainerStreamProducer(
			"stream-1",
			USER,
			"thread-1",
			() => producer.stream,
		);

		const firstClient = createTrainerStreamConsumer("stream-1");
		const firstReader = firstClient.getReader();
		const firstRead = firstReader.read();
		producer.push({
			type: "RUN_STARTED",
			runId: "run-1",
			threadId: "thread-1",
			model: "test-model",
			timestamp: 0,
		});
		expect(await firstRead).toMatchObject({ done: false });
		await firstReader.cancel();

		// Nobody is attached now; the run must carry on regardless.
		producer.push({
			type: "TEXT_MESSAGE_CONTENT",
			messageId: "msg-1",
			delta: "late reply",
			content: "late reply",
			model: "test-model",
			timestamp: 1,
		});
		producer.close();
		await settle();

		const replay = await readAll(createTrainerStreamConsumer("stream-1"));
		expect(replay).toContain("late reply");
		expect(replay.endsWith("data: [DONE]\n\n")).toBe(true);
	});

	it("stops the run only when asked to", async () => {
		const producer = manualProducer();
		let runSignal: AbortSignal | undefined;
		startTrainerStreamProducer("stream-2", USER, "thread-2", (signal) => {
			runSignal = signal;
			return producer.stream;
		});
		await settle();

		expect(runSignal?.aborted).toBe(false);
		expect(cancelTrainerStream("stream-2")).toBe(true);
		expect(runSignal?.aborted).toBe(true);
		expect(cancelTrainerStream("unknown")).toBe(false);
	});

	it.each([
		["waits for the model", (signal: AbortSignal) => signal.throwIfAborted()],
		["has just sent something", () => {}],
	])(
		"marks a run as over when it is stopped while it %s",
		async (name, end) => {
			const id = `stream-stop-${name}`;
			startTrainerStreamProducer(id, USER, undefined, async function* (signal) {
				yield { type: "RUN_STARTED" } as ProducerChunk;
				await new Promise((resolve) =>
					signal.addEventListener("abort", resolve),
				);
				end(signal);
				yield { type: "TEXT_MESSAGE_CONTENT" } as ProducerChunk;
			});
			const watching = readAll(createTrainerStreamConsumer(id));
			await settle();
			cancelTrainerStream(id);

			const stopped = 'data: {"type":"RUN_STARTED"}\n\ndata: [DONE]\n\n';
			expect(await watching).toBe(stopped);
			expect(await readAll(createTrainerStreamConsumer(id))).toBe(stopped);
		},
	);

	it("ends a run that outlives its deadline with an error", async () => {
		startTrainerStreamProducer(
			"stream-timeout",
			USER,
			undefined,
			async function* (signal) {
				yield { type: "RUN_STARTED" } as ProducerChunk;
				await new Promise((_resolve, reject) => {
					signal.addEventListener("abort", () => reject(signal.reason));
				});
			},
			10,
		);

		const replay = await readAll(createTrainerStreamConsumer("stream-timeout"));
		expect(replay).toContain("RUN_ERROR");
		expect(replay).toContain("took too long");
		expect(replay.endsWith("data: [DONE]\n\n")).toBe(true);
	});

	it("finds the stream still producing for a thread, and nothing once it is done", async () => {
		expect(findActiveTrainerStreamId("thread-3")).toBeNull();

		const producer = manualProducer();
		startTrainerStreamProducer(
			"stream-3",
			USER,
			"thread-3",
			() => producer.stream,
		);
		expect(findActiveTrainerStreamId("thread-3")).toBe("stream-3");
		expect(findActiveTrainerStreamId("thread-other")).toBeNull();

		producer.close();
		await settle();
		expect(findActiveTrainerStreamId("thread-3")).toBeNull();
	});
});
