import type {
	StravaDescriptionActionResult,
	StravaDescriptionPublishResponse,
} from "@fit-analyzer/shared";
import type { StravaDescriptionKey } from "./stravaDescriptionRepo.js";

/**
 * Runs Strava description publishes one at a time per Strava activity.
 *
 * Three jobs:
 * - **Debounce** an import: the uploader (MyWhoosh, Garmin, restortrain) may
 *   write its own description moments after the ride appears. Waiting a minute
 *   lets it settle so the merge sees its text.
 * - **Serialize** per activity so a webhook, a manual publish and a retry for
 *   the same ride cannot interleave read-modify-write.
 * - **Retry** a failed publish with backoff, and re-enqueue rows a restart left
 *   pending.
 *
 * The queue is in memory; the sync table is the durable record. That is enough
 * for v1: a lost debounce only means the athlete can publish manually.
 */

export interface StravaDescriptionQueuePublisher {
	publishForActivity(
		userId: string,
		activityId: string,
		options?: { text?: string; force?: boolean },
	): Promise<StravaDescriptionPublishResponse>;
	removeForActivity(
		userId: string,
		activityId: string,
		options?: { force?: boolean },
	): Promise<StravaDescriptionPublishResponse>;
}

export interface StravaDescriptionQueueDeps {
	publisher: StravaDescriptionQueuePublisher;
	/** The stable Strava id for a local activity, used as the serialization key. */
	resolveStravaActivityId(userId: string, activityId: string): string | null;
	/** Rows a restart left pending. */
	listPending(): StravaDescriptionKey[];
	/** The current local row for a Strava id (a restored ride has a new local id). */
	resolveActivityId?(userId: string, stravaActivityId: string): string | null;
	/**
	 * False when the athlete turned automatic publishing off after this run was
	 * queued. Manual publishes pass `manual: true` and bypass this.
	 */
	shouldPublish?(userId: string): boolean;
	sleep(ms: number): Promise<void>;
	/** Wait before the first automatic publish. */
	debounceMs?: number;
	/** Backoff for publishes that end in an error state. */
	retryDelaysMs?: number[];
	timers?: {
		setTimeout(handler: () => void, ms: number): unknown;
		clearTimeout(handle: unknown): void;
	};
}

export interface StravaDescriptionPublishRequest {
	text?: string;
	force?: boolean;
	/** An athlete-initiated publish; it runs even when auto mode is off. */
	manual?: boolean;
}

export type StravaDescriptionQueue = ReturnType<
	typeof createStravaDescriptionQueue
>;

const DEFAULT_DEBOUNCE_MS = 45_000;
const DEFAULT_RETRY_DELAYS_MS = [60_000, 5 * 60_000];

const defaultTimers = {
	setTimeout: (handler: () => void, ms: number) => setTimeout(handler, ms),
	clearTimeout: (handle: unknown) =>
		clearTimeout(handle as ReturnType<typeof setTimeout>),
};

export function createStravaDescriptionQueue(deps: StravaDescriptionQueueDeps) {
	const debounceMs = deps.debounceMs ?? DEFAULT_DEBOUNCE_MS;
	const retryDelaysMs = deps.retryDelaysMs ?? DEFAULT_RETRY_DELAYS_MS;
	const timers = deps.timers ?? defaultTimers;

	const timersByKey = new Map<string, unknown>();
	const chains = new Map<string, Promise<unknown>>();

	function keyFor(userId: string, activityId: string): string {
		const stravaId = deps.resolveStravaActivityId(userId, activityId);
		// A ride Strava has not been matched to yet is keyed by its local id;
		// the publish looks the Strava side up and links it afterwards.
		return stravaId
			? `strava:${userId}:${stravaId}`
			: `activity:${userId}:${activityId}`;
	}

	/** Run `fn` after every earlier run for the same activity has settled. */
	function runExclusive<T>(key: string, fn: () => Promise<T>): Promise<T> {
		const previous = chains.get(key) ?? Promise.resolve();
		const next = previous.then(fn, fn);
		const tail = next.then(
			() => undefined,
			() => undefined,
		);
		chains.set(key, tail);
		void tail.finally(() => {
			// Only the last queued run may drop the chain.
			if (chains.get(key) === tail) chains.delete(key);
		});
		return next;
	}

	/** One publish attempt per lock; backoff waits happen between attempts. */
	async function attemptWithRetry<T>(
		key: string,
		attempt: () => Promise<T>,
		isRetryable: (result: T) => boolean,
	): Promise<T> {
		for (let index = 0; ; index++) {
			const result = await runExclusive(key, attempt);
			if (!isRetryable(result) || index >= retryDelaysMs.length) {
				return result;
			}
			await deps.sleep(retryDelaysMs[index]);
		}
	}

	async function publishNow(
		userId: string,
		activityId: string,
		request: StravaDescriptionPublishRequest = {},
	): Promise<StravaDescriptionPublishResponse> {
		if (!request.manual && deps.shouldPublish && !deps.shouldPublish(userId)) {
			return { status: "unchanged" };
		}
		try {
			return await attemptWithRetry(
				keyFor(userId, activityId),
				() =>
					deps.publisher.publishForActivity(userId, activityId, {
						text: request.text,
						force: request.force,
					}),
				// The publisher already retries a 429/5xx twice on its own. Only an
				// automatic publish may wait out the long backoff; a manual one is an
				// HTTP request the athlete is watching, so it answers right away.
				(result) => !request.manual && result.status === "error",
			);
		} catch (error) {
			return {
				status: "error" satisfies StravaDescriptionActionResult,
				error: error instanceof Error ? error.message : "Publish failed",
			};
		}
	}

	async function removeNow(
		userId: string,
		activityId: string,
		request: { force?: boolean } = {},
	): Promise<StravaDescriptionPublishResponse> {
		try {
			return await attemptWithRetry(
				keyFor(userId, activityId),
				() =>
					deps.publisher.removeForActivity(userId, activityId, {
						force: request.force,
					}),
				// Removal is always athlete-initiated, so it answers without the
				// long automatic backoff.
				() => false,
			);
		} catch (error) {
			return {
				status: "error" satisfies StravaDescriptionActionResult,
				error: error instanceof Error ? error.message : "Remove failed",
			};
		}
	}

	function enqueue(
		userId: string,
		activityId: string,
		options: { delayMs?: number } = {},
	): void {
		const key = keyFor(userId, activityId);
		const existing = timersByKey.get(key);
		if (existing !== undefined) timers.clearTimeout(existing);

		const delay = options.delayMs ?? debounceMs;
		const handle = timers.setTimeout(() => {
			timersByKey.delete(key);
			void publishNow(userId, activityId);
		}, delay);
		timersByKey.set(key, handle);
	}

	/** Re-enqueue rows left pending by a restart and start them soon. */
	function startupSweep(): number {
		const rows = deps.listPending();
		let started = 0;
		for (const row of rows) {
			const activityId =
				deps.resolveActivityId?.(row.userId, row.stravaActivityId) ??
				row.activityId;
			enqueue(row.userId, activityId, { delayMs: 0 });
			started++;
		}
		return started;
	}

	return {
		enqueue,
		publishNow,
		removeNow,
		startupSweep,
	};
}
