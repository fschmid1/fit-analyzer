import type { StreamChunk } from "@tanstack/ai";
import type { SubscribeConnectionAdapter } from "@tanstack/ai-client";
import type { ToolStreamChunk } from "@fit-analyzer/shared";
import { cancelTrainerStream } from "./api";
import { randomUUID } from "./randomUUID";

type TrainerChunk = StreamChunk | ToolStreamChunk;

const CHAT_URL = "/api/trainer/chat";
const REATTACH_DELAYS_MS = [500, 1_000, 2_000, 4_000, 8_000];

/**
 * Join two chunks that carry consecutive deltas of the same text, or return
 * null when they cannot be joined. Only deltas count; a cumulative `content`
 * would go stale and is dropped.
 */
function joinDeltas(a: TrainerChunk, b: TrainerChunk): TrainerChunk | null {
	if (
		a.type === "TEXT_MESSAGE_CONTENT" &&
		b.type === "TEXT_MESSAGE_CONTENT" &&
		a.messageId === b.messageId &&
		a.delta &&
		b.delta
	) {
		return { ...b, delta: a.delta + b.delta, content: undefined };
	}
	if (
		a.type === "STEP_FINISHED" &&
		b.type === "STEP_FINISHED" &&
		a.stepId === b.stepId &&
		a.delta &&
		b.delta
	) {
		return { ...b, delta: a.delta + b.delta, content: undefined };
	}
	return null;
}

/**
 * Chunks waiting for the chat client, which takes them one per event-loop
 * turn. Deltas that pile up are joined, so replaying a long reply is a few
 * updates rather than thousands.
 */
export function createChunkQueue() {
	let buffer: TrainerChunk[] = [];
	let waiters: Array<(chunk: TrainerChunk | null) => void> = [];
	let closed = false;

	return {
		push(chunk: TrainerChunk) {
			if (closed) return;
			const waiter = waiters.shift();
			if (waiter) {
				waiter(chunk);
				return;
			}
			const last = buffer.at(-1);
			const joined = last && joinDeltas(last, chunk);
			if (joined) buffer[buffer.length - 1] = joined;
			else buffer.push(chunk);
		},
		close() {
			closed = true;
			const pending = waiters;
			waiters = [];
			for (const waiter of pending) waiter(null);
		},
		/** Reopen for a new stream. Waiters stay: they belong to its consumer. */
		reset() {
			buffer = [];
			closed = false;
		},
		async *subscribe(abortSignal?: AbortSignal): AsyncIterable<TrainerChunk> {
			while (!abortSignal?.aborted) {
				const next =
					buffer.shift() ??
					(closed
						? null
						: await new Promise<TrainerChunk | null>((resolve) => {
								const onAbort = () => resolve(null);
								waiters.push((chunk) => {
									abortSignal?.removeEventListener("abort", onAbort);
									resolve(chunk);
								});
								abortSignal?.addEventListener("abort", onAbort, {
									once: true,
								});
							}));
				if (next === null) break;
				yield next;
			}
		},
	};
}

/**
 * Read the server's event stream. True only when the server itself marked the
 * run as over with [DONE]; a connection that ends earlier says nothing about
 * the run.
 */
export async function readTrainerStream(
	body: ReadableStream<Uint8Array>,
	onChunk: (chunk: TrainerChunk) => void,
): Promise<boolean> {
	const reader = body.getReader();
	const decoder = new TextDecoder();
	let buffer = "";
	while (true) {
		const { done, value } = await reader.read();
		if (done) return false;
		buffer += decoder.decode(value, { stream: true });
		const events = buffer.split("\n\n");
		buffer = events.pop() ?? "";
		for (const event of events) {
			const data = event
				.split("\n")
				.find((line) => line.startsWith("data: "))
				?.slice(6);
			if (data === undefined) continue;
			if (data === "[DONE]") return true;
			onChunk(JSON.parse(data) as TrainerChunk);
		}
	}
}

async function openStream(
	url: string,
	init: RequestInit,
): Promise<ReadableStream<Uint8Array>> {
	const response = await fetch(url, { credentials: "same-origin", ...init });
	if (!response.ok) {
		const body = (await response.json().catch(() => null)) as {
			error?: string;
		} | null;
		throw new StreamResponseError(
			response.status,
			body?.error ?? `HTTP ${response.status} ${response.statusText}`,
		);
	}
	if (!response.body) throw new Error("Response body is not readable");
	return response.body;
}

class StreamResponseError extends Error {
	constructor(
		readonly status: number,
		message: string,
	) {
		super(message);
		this.name = "StreamResponseError";
	}
}

function delay(ms: number, signal?: AbortSignal): Promise<void> {
	return new Promise((resolve) => {
		const timer = setTimeout(resolve, ms);
		signal?.addEventListener(
			"abort",
			() => {
				clearTimeout(timer);
				resolve();
			},
			{ once: true },
		);
	});
}

/**
 * Deliver every chunk of a run exactly once. The run lives on the server and
 * replays its chunks from the first one to whoever attaches, so when the
 * connection drops this attaches again and skips what was already delivered.
 * That includes the very first request: when its connection fails, the server
 * may have received it all the same.
 */
export async function followRun(
	open: (attach: boolean) => Promise<ReadableStream<Uint8Array>>,
	onChunk: (chunk: TrainerChunk) => void,
	options: { attach: boolean; signal?: AbortSignal; delaysMs?: number[] },
): Promise<void> {
	const { signal, delaysMs = REATTACH_DELAYS_MS } = options;
	let delivered = 0;
	let terminal = false;
	let failures = 0;

	const interrupted =
		"The coach's reply was interrupted. Retry the message to get a new one.";

	/** Attach with growing delays. Null when the athlete gave up waiting. */
	async function reattach(errors: { gone: string; unreachable: string }) {
		while (failures < delaysMs.length) {
			await delay(delaysMs[failures++], signal);
			if (signal?.aborted) return null;
			try {
				return await open(true);
			} catch (error) {
				if (error instanceof StreamResponseError && error.status === 404) {
					throw new Error(errors.gone);
				}
			}
		}
		throw new Error(errors.unreachable);
	}

	let body: ReadableStream<Uint8Array> | null;
	try {
		body = await open(options.attach);
	} catch (error) {
		if (signal?.aborted || error instanceof StreamResponseError) throw error;
		body = await reattach({
			gone: options.attach
				? interrupted
				: "The message did not reach the coach. Retry it to send it again.",
			unreachable:
				"Could not reach the coach. Check your connection and retry the message.",
		});
		failures = 0;
	}

	while (body) {
		let position = 0;
		const deliveredBefore = delivered;
		let failure: unknown = null;
		try {
			const done = await readTrainerStream(body, (chunk) => {
				if (position++ < delivered) return;
				delivered = position;
				if (chunk.type === "RUN_FINISHED" || chunk.type === "RUN_ERROR") {
					terminal = true;
				}
				onChunk(chunk);
			});
			if (done) break;
		} catch (error) {
			failure = error;
		}
		if (signal?.aborted) return;
		if (terminal) break;

		if (delivered > deliveredBefore) failures = 0;
		// A stream that ends cleanly twice at the same chunk was stopped, from
		// another page or by its deadline.
		else if (!failure && failures > 0) break;

		body = await reattach({
			gone: interrupted,
			unreachable:
				"Lost the connection to the coach. The reply continues on the server; reopen the thread to see it.",
		});
	}

	if (!terminal && !signal?.aborted) {
		// The chat client waits for a terminal event before it is ready again.
		onChunk({
			type: "RUN_FINISHED",
			runId: "stopped",
			model: "",
			timestamp: Date.now(),
			finishReason: "stop",
		});
	}
}

export interface TrainerStreamConnection extends SubscribeConnectionAdapter {
	/** Make the next request watch a run that is already going on the server. */
	attachNext(streamId: string): void;
	/** Stop the current run on the server; detaching alone lets it finish. */
	cancelRun(): Promise<void>;
}

export function createTrainerStreamConnection(
	threadId: string,
): TrainerStreamConnection {
	const queue = createChunkQueue();
	let latestRequest = 0;
	let activeStreamId: string | null = null;
	let attachStreamId: string | null = null;

	return {
		attachNext(streamId) {
			attachStreamId = streamId;
		},
		async cancelRun() {
			const streamId = activeStreamId;
			activeStreamId = null;
			if (streamId) await cancelTrainerStream(streamId);
		},
		subscribe(abortSignal) {
			queue.reset();
			return queue.subscribe(abortSignal) as AsyncIterable<StreamChunk>;
		},
		async send(messages, data, abortSignal) {
			const request = ++latestRequest;
			const attach = attachStreamId !== null;
			const streamId = attachStreamId ?? randomUUID();
			attachStreamId = null;
			activeStreamId = streamId;
			queue.reset();

			try {
				await followRun(
					(attachOnly) =>
						attachOnly
							? openStream(`${CHAT_URL}/${streamId}`, { signal: abortSignal })
							: openStream(CHAT_URL, {
									method: "POST",
									headers: { "Content-Type": "application/json" },
									// The server has the rest of the thread.
									body: JSON.stringify({
										...data,
										threadId,
										messages: messages.slice(-1),
										streamId,
									}),
									signal: abortSignal,
								}),
					(chunk) => {
						if (request === latestRequest) queue.push(chunk);
					},
					{ attach, signal: abortSignal },
				);
			} finally {
				if (request === latestRequest) {
					// What an aborted request left unread belongs to a run the
					// athlete no longer watches.
					if (abortSignal?.aborted) queue.reset();
					queue.close();
					activeStreamId = null;
				}
			}
		},
	};
}
