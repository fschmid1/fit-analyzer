import type { StreamChunk } from "@tanstack/ai";
import type { ToolStreamChunk } from "@fit-analyzer/shared";
import { db } from "../db.js";
import { RUN_TIMEOUT_MS } from "./coachRunDeadline.js";

const updateContextTokensStmt = db.prepare(
	"UPDATE trainer_chats SET context_tokens = ?, updated_at = datetime('now') WHERE id = ? AND user_id = ?",
);

type RegistryEntry = {
	chunks: string[];
	done: boolean;
	waiters: Set<() => void>;
	startedAt: number;
	userId: string | null;
	threadId: string | null;
	abortController: AbortController | null;
};

type ProducerChunk = StreamChunk | ToolStreamChunk;

/**
 * Builds the run's chunk stream for a caller-supplied abort signal. The
 * registry owns that signal: it fires when the athlete stops the run or when
 * the run exceeds its deadline, never when a client disconnects.
 */
export type ProducerFactory = (
	abortSignal: AbortSignal,
) => AsyncIterable<ProducerChunk>;

const ONE_HOUR_MS = 60 * 60 * 1000;

/**
 * Marks every run that is over. A run the athlete stopped has it without a
 * RUN_FINISHED or RUN_ERROR before it; a stream that ends without it was cut
 * off, and the run may still be going.
 */
const DONE = "data: [DONE]\n\n";
const registry = new Map<string, RegistryEntry>();

function getOrCreateEntry(streamId: string): RegistryEntry {
	const existing = registry.get(streamId);
	if (existing) return existing;

	const entry: RegistryEntry = {
		chunks: [],
		done: false,
		waiters: new Set(),
		startedAt: Date.now(),
		userId: null,
		threadId: null,
		abortController: null,
	};
	registry.set(streamId, entry);
	return entry;
}

function notify(entry: RegistryEntry) {
	const waiters = Array.from(entry.waiters);
	entry.waiters.clear();
	for (const waiter of waiters) waiter();
}

function cleanupIfExpired(streamId: string, entry: RegistryEntry) {
	if (!entry.done) return;
	if (Date.now() - entry.startedAt < ONE_HOUR_MS) return;
	registry.delete(streamId);
}

/**
 * Start a coach run on the server. The run is detached from the request that
 * started it: it keeps producing until the model finishes, the athlete stops
 * it (`cancelTrainerStream`) or it times out. Consumers attach and detach as
 * often as they like and always receive every chunk from the beginning.
 */
export function startTrainerStreamProducer(
	streamId: string,
	userId: string,
	threadId: string | undefined,
	createStream: ProducerFactory,
	timeoutMs = RUN_TIMEOUT_MS,
) {
	const entry = getOrCreateEntry(streamId);
	if (entry.chunks.length > 0 || entry.done) {
		return;
	}
	entry.userId = userId;
	entry.threadId = threadId ?? null;

	const abortController = new AbortController();
	entry.abortController = abortController;
	let timeout: Error | null = null;
	const timeoutId = setTimeout(() => {
		timeout = new Error("The coach took too long and the run was stopped");
		abortController.abort(timeout);
	}, timeoutMs);

	const endWithError = (error: unknown) => {
		entry.chunks.push(
			`data: ${JSON.stringify({
				type: "RUN_ERROR",
				timestamp: Date.now(),
				error: {
					message:
						error instanceof Error ? error.message : "Unknown error occurred",
				},
			})}\n\n`,
			DONE,
		);
	};

	void (async () => {
		let lastPromptTokens: number | undefined;
		try {
			for await (const chunk of createStream(abortController.signal)) {
				if (abortController.signal.aborted) break;
				entry.chunks.push(`data: ${JSON.stringify(chunk)}\n\n`);
				notify(entry);
				if (
					chunk.type === "RUN_FINISHED" &&
					"usage" in chunk &&
					chunk.usage &&
					typeof chunk.usage === "object" &&
					"promptTokens" in chunk.usage &&
					typeof chunk.usage.promptTokens === "number"
				) {
					lastPromptTokens = chunk.usage.promptTokens;
				}
			}
			if (timeout) endWithError(timeout);
			else entry.chunks.push(DONE);
		} catch (error) {
			if (timeout) endWithError(timeout);
			else if (abortController.signal.aborted) entry.chunks.push(DONE);
			else endWithError(error);
		} finally {
			clearTimeout(timeoutId);
			entry.done = true;
			entry.abortController = null;
			if (
				lastPromptTokens !== undefined &&
				lastPromptTokens > 0 &&
				entry.threadId &&
				entry.userId
			) {
				try {
					updateContextTokensStmt.run(
						lastPromptTokens,
						entry.threadId,
						entry.userId,
					);
				} catch {
					// Persisting context tokens is best-effort; don't fail the stream.
				}
			}
			notify(entry);
			setTimeout(() => cleanupIfExpired(streamId, entry), ONE_HOUR_MS);
		}
	})();
}

export function hasActiveTrainerStream(streamId: string): boolean {
	const entry = registry.get(streamId);
	return Boolean(entry && (!entry.done || entry.chunks.length > 0));
}

/**
 * The stream of the coach run still going for `threadId`, if any. A run that was
 * told to end may take a moment to wind down, but there is nothing to watch.
 */
export function findActiveTrainerStreamId(threadId: string): string | null {
	for (const [streamId, entry] of registry) {
		if (
			entry.threadId === threadId &&
			!entry.done &&
			!entry.abortController?.signal.aborted
		) {
			return streamId;
		}
	}
	return null;
}

/** Stop a run on the athlete's request. False when nothing is producing. */
export function cancelTrainerStream(streamId: string): boolean {
	const entry = registry.get(streamId);
	if (!entry || entry.done) return false;
	entry.abortController?.abort();
	return true;
}

export function verifyStreamOwner(streamId: string, userId: string): boolean {
	const entry = registry.get(streamId);
	if (!entry) return false;
	return entry.userId === null || entry.userId === userId;
}

/**
 * A client view of a run. Cancelling it (a closed tab, a dropped connection)
 * only detaches that client; the run itself carries on and its result is
 * persisted regardless.
 */
export function createTrainerStreamConsumer(
	streamId: string,
): ReadableStream<string> {
	const entry = getOrCreateEntry(streamId);
	let waiter: (() => void) | null = null;

	return new ReadableStream<string>({
		start(controller) {
			let index = 0;
			let closed = false;

			const flush = () => {
				if (closed) return;

				while (index < entry.chunks.length) {
					const chunk = entry.chunks[index];
					if (chunk === undefined) break;
					controller.enqueue(chunk);
					index++;
				}

				if (entry.done) {
					closed = true;
					if (waiter) {
						entry.waiters.delete(waiter);
					}
					controller.close();
				}
			};

			waiter = () => {
				if (!closed) {
					const currentWaiter = waiter;
					if (currentWaiter) {
						entry.waiters.add(currentWaiter);
					}
				}
				flush();
			};

			entry.waiters.add(waiter);
			flush();
		},
		cancel() {
			if (waiter) {
				entry.waiters.delete(waiter);
			}
		},
	});
}
