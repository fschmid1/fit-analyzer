import { describe, expect, it } from "bun:test";
import {
	createStravaDescriptionQueue,
	type StravaDescriptionQueueDeps,
	type StravaDescriptionQueuePublisher,
} from "./stravaDescriptionQueue.js";

interface FakeTimers {
	timers: NonNullable<StravaDescriptionQueueDeps["timers"]>;
	delays(): number[];
	fireAll(): void;
	pending(): number;
}

function makeTimers(): FakeTimers {
	let nextId = 1;
	const handles = new Map<number, { handler: () => void; delay: number }>();
	return {
		timers: {
			setTimeout: (handler, delay) => {
				const id = nextId++;
				handles.set(id, { handler, delay });
				return id;
			},
			clearTimeout: (handle) => {
				handles.delete(handle as number);
			},
		},
		delays: () => [...handles.values()].map((entry) => entry.delay),
		fireAll: () => {
			const entries = [...handles.values()];
			handles.clear();
			for (const entry of entries) entry.handler();
		},
		pending: () => handles.size,
	};
}

interface RecordedCall {
	userId: string;
	activityId: string;
}

function makePublisher(
	publish: (
		userId: string,
		activityId: string,
	) => Promise<{ status: "published" | "error" | "not_linked" }>,
): { publisher: StravaDescriptionQueuePublisher; calls: RecordedCall[] } {
	const calls: RecordedCall[] = [];
	return {
		calls,
		publisher: {
			publishForActivity: async (userId, activityId) => {
				calls.push({ userId, activityId });
				return publish(userId, activityId);
			},
			removeForActivity: async () => ({ status: "removed" }),
		},
	};
}

function setup(options: {
	publish?: (
		userId: string,
		activityId: string,
	) => Promise<{ status: "published" | "error" | "not_linked" }>;
	pending?: { userId: string; stravaActivityId: string; activityId: string }[];
	resolveActivityId?: (
		userId: string,
		stravaActivityId: string,
	) => string | null;
	shouldPublish?: (userId: string) => boolean;
}) {
	const clock = makeTimers();
	const { publisher, calls } = makePublisher(
		options.publish ?? (async () => ({ status: "published" })),
	);
	const sleeps: number[] = [];
	const queue = createStravaDescriptionQueue({
		publisher,
		resolveStravaActivityId: (_userId, activityId) =>
			activityId.startsWith("unlinked") ? null : `strava-${activityId}`,
		listPending: () => options.pending ?? [],
		resolveActivityId: options.resolveActivityId,
		shouldPublish: options.shouldPublish,
		sleep: async (ms) => {
			sleeps.push(ms);
		},
		debounceMs: 1234,
		retryDelaysMs: [5, 7],
		timers: clock.timers,
	});
	return { queue, calls, sleeps, clock };
}

describe("stravaDescriptionQueue", () => {
	it("debounces repeated enqueues for the same activity into one publish", async () => {
		const { queue, calls, clock } = setup({});
		queue.enqueue("user-1", "local-1");
		queue.enqueue("user-1", "local-1");

		expect(clock.pending()).toBe(1);
		expect(clock.delays()).toEqual([1234]);

		clock.fireAll();
		await new Promise((resolve) => setTimeout(resolve, 0));

		expect(calls).toEqual([{ userId: "user-1", activityId: "local-1" }]);
	});

	it("keeps separate timers for separate activities", () => {
		const { queue, clock } = setup({});
		queue.enqueue("user-1", "local-1");
		queue.enqueue("user-1", "local-2");
		expect(clock.pending()).toBe(2);
	});

	it("serializes two publishes for the same Strava activity", async () => {
		let release: () => void = () => {};
		const gate = new Promise<void>((resolve) => {
			release = resolve;
		});
		let concurrent = 0;
		let maxConcurrent = 0;
		const { queue, calls } = setup({
			publish: async () => {
				concurrent++;
				maxConcurrent = Math.max(maxConcurrent, concurrent);
				await gate;
				concurrent--;
				return { status: "published" };
			},
		});

		const first = queue.publishNow("user-1", "local-1");
		const second = queue.publishNow("user-1", "local-1");
		await new Promise((resolve) => setTimeout(resolve, 0));

		expect(calls).toHaveLength(1);
		release();
		await Promise.all([first, second]);

		expect(calls).toHaveLength(2);
		expect(maxConcurrent).toBe(1);
	});

	it("runs publishes for different activities concurrently", async () => {
		let release: () => void = () => {};
		const gate = new Promise<void>((resolve) => {
			release = resolve;
		});
		const { queue, calls } = setup({
			publish: async () => {
				await gate;
				return { status: "published" };
			},
		});

		const first = queue.publishNow("user-1", "local-1");
		const second = queue.publishNow("user-1", "local-2");
		await new Promise((resolve) => setTimeout(resolve, 0));
		expect(calls).toHaveLength(2);
		release();
		await Promise.all([first, second]);
	});

	it("retries an error result with backoff and reports the final outcome", async () => {
		let attempts = 0;
		const { queue, sleeps } = setup({
			publish: async () =>
				attempts++ === 0 ? { status: "error" } : { status: "published" },
		});

		const result = await queue.publishNow("user-1", "local-1");
		expect(result.status).toBe("published");
		expect(sleeps).toEqual([5]);
	});

	it("stops retrying after the configured backoff", async () => {
		const { queue, sleeps } = setup({
			publish: async () => ({ status: "error" }),
		});
		const result = await queue.publishNow("user-1", "local-1");
		expect(result.status).toBe("error");
		expect(sleeps).toEqual([5, 7]);
	});

	it("re-enqueues pending rows against the current local activity id", async () => {
		const { queue, calls, clock } = setup({
			pending: [
				{
					userId: "user-1",
					stravaActivityId: "strava-old",
					activityId: "deleted-local",
				},
			],
			resolveActivityId: () => "current-local",
		});

		expect(queue.startupSweep()).toBe(1);
		expect(clock.delays()).toEqual([0]);
		clock.fireAll();
		await new Promise((resolve) => setTimeout(resolve, 0));

		expect(calls).toEqual([{ userId: "user-1", activityId: "current-local" }]);
	});

	it("does not publish a queued run after auto-publishing was turned off", async () => {
		const { queue, calls } = setup({
			shouldPublish: () => false,
		});
		const result = await queue.publishNow("user-1", "local-1");
		expect(result.status).toBe("unchanged");
		expect(calls).toHaveLength(0);
	});

	it("publishes manually even when auto-publishing is off", async () => {
		const { queue, calls } = setup({
			shouldPublish: () => false,
		});
		const result = await queue.publishNow("user-1", "local-1", {
			manual: true,
		});
		expect(result.status).toBe("published");
		expect(calls).toHaveLength(1);
	});

	it("answers a manual publish without the automatic backoff", async () => {
		const { queue, calls, sleeps } = setup({
			publish: async () => ({ status: "error" }),
		});
		const result = await queue.publishNow("user-1", "local-1", {
			manual: true,
		});
		expect(result.status).toBe("error");
		expect(calls).toHaveLength(1);
		expect(sleeps).toHaveLength(0);
	});
});
