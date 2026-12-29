import { describe, expect, it, mock } from "bun:test";
import {
	createAnalysisQueue,
	type AnalysisRunContext,
} from "./activityAnalysisQueue.js";
import type { AnalysisStatus } from "@fit-analyzer/shared";

/** An in-memory stand-in for the status columns on the activities table. */
function fakeRepo() {
	const status = new Map<string, AnalysisStatus>();
	return {
		status,
		markQueued: mock(
			(_id: string, _userId: string) => void status.set(_id, "queued"),
		),
		markRunning: mock((id: string) => void status.set(id, "running")),
		// The queue never writes these; they exist to satisfy the repo shape.
		getState: () => null,
		markDone: mock(() => {}),
		markError: mock(() => {}),
		markStopped: () => {},
		// Newest first, like the real query.
		listQueued: () =>
			[...status.entries()]
				.filter(([, s]) => s === "queued")
				.map(([id]) => ({ id, user_id: id.split(":")[0] ?? "" }))
				.reverse(),
		requeueInterrupted: () => 0,
	};
}

type Harness = {
	queue: ReturnType<typeof createAnalysisQueue>;
	repo: ReturnType<typeof fakeRepo>;
	runs: Map<string, { ctx: AnalysisRunContext; finish: () => void }>;
	cancelled: string[];
	started: string[];
};

function harness(options: { maxPerUser?: number; maxTotal?: number } = {}) {
	const repo = fakeRepo();
	const runs = new Map<
		string,
		{ ctx: AnalysisRunContext; finish: () => void }
	>();
	const cancelled: string[] = [];
	const started: string[] = [];
	const queue = createAnalysisQueue({
		repo,
		cancel: (streamId) => void cancelled.push(streamId),
		...options,
		run: (_userId, activityId, ctx) =>
			new Promise<void>((resolve) => {
				started.push(activityId);
				runs.set(activityId, { ctx, finish: resolve });
			}),
	});
	return { queue, runs, cancelled, started, status: repo.status, repo };
}

/** Let launched runs register themselves before assertions. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

describe("analysisQueue", () => {
	it("starts a run on request and joins a second request to it", async () => {
		const h = harness();

		const first = h.queue.start("u", "ride-1");
		const second = h.queue.start("u", "ride-1");

		expect(second).toBe(first);
		await settle();
		expect(h.started).toEqual(["ride-1"]);
		expect(h.status.get("ride-1")).toBe("running");
	});

	/** Queue rides without starting anything, to set up a backlog. */
	function queueBacklog(h: Harness, ids: string[]) {
		for (const id of ids) h.repo.markQueued(id, id.split(":")[0] ?? "");
	}

	it("runs queued rides up to the caps, newest first", async () => {
		const h = harness({ maxTotal: 2 });
		queueBacklog(h, ["u:old", "u:new", "v:other"]);

		await h.queue.pump();
		await settle();

		// Two run at once in total; the oldest ride waits for a free slot.
		expect(h.started).toEqual(["v:other", "u:new"]);

		// A freed total slot is no help: the athlete's older ride still waits
		// behind their own newer one.
		h.runs.get("v:other")?.finish();
		await settle();
		expect(h.started).toEqual(["v:other", "u:new"]);

		h.runs.get("u:new")?.finish();
		await settle();
		expect(h.started).toEqual(["v:other", "u:new", "u:old"]);
	});

	it("gives each athlete at most one run at a time", async () => {
		const h = harness();
		queueBacklog(h, ["u:a", "u:b", "v:c"]);

		await h.queue.pump();
		await settle();

		expect(h.started).toEqual(["v:c", "u:b"]);

		// The athlete's second ride waits until their first is finished.
		h.runs.get("u:b")?.finish();
		await settle();
		expect(h.started).toEqual(["v:c", "u:b", "u:a"]);
	});

	it("replaces a run in flight when the ride changed and is queued again", async () => {
		const h = harness();
		h.queue.enqueue("u", "ride-1");
		await settle();
		const old = h.runs.get("ride-1");
		h.queue.enqueue("u", "ride-1");
		await settle();

		expect(h.started).toEqual(["ride-1", "ride-1"]);
		expect(h.cancelled).toEqual([old?.ctx.streamId ?? ""]);
		expect(old?.ctx.isCurrent()).toBe(false);
	});

	it("restart cancels the run in flight and the old run cannot settle over the new one", async () => {
		const h = harness();
		const oldStream = h.queue.start("u", "ride-1");
		await settle();
		const oldRun = h.runs.get("ride-1");

		const newStream = h.queue.restart("u", "ride-1");
		expect(newStream).not.toBe(oldStream);
		expect(h.cancelled).toEqual([oldStream]);
		expect(oldRun?.ctx.isCurrent()).toBe(false);

		// The superseded run finishes late: it must not free the new run's slot.
		oldRun?.finish();
		await settle();
		expect(h.queue.getInFlight("ride-1")?.streamId).toBe(newStream);
	});

	it("leaves nothing in flight when the status write fails, and can run the ride later", async () => {
		const h = harness();
		h.repo.markRunning.mockImplementationOnce(() => {
			throw new Error("SQLITE_BUSY");
		});

		expect(() => h.queue.start("u", "ride-1")).toThrow("SQLITE_BUSY");
		expect(h.queue.getInFlight("ride-1")).toBeNull();
		expect(h.started).toEqual([]);

		// The failure was transient: the ride starts normally on a later try.
		const streamId = h.queue.start("u", "ride-1");
		await settle();
		expect(h.started).toEqual(["ride-1"]);
		expect(h.status.get("ride-1")).toBe("running");
		expect(h.queue.getInFlight("ride-1")?.streamId).toBe(streamId);
	});

	it("does not cancel a healthy run when a failed restart cannot be recorded", async () => {
		const h = harness();
		const oldStream = h.queue.start("u", "ride-1");
		await settle();

		h.repo.markRunning.mockImplementationOnce(() => {
			throw new Error("SQLITE_BUSY");
		});
		expect(() => h.queue.restart("u", "ride-1")).toThrow("SQLITE_BUSY");

		// The run in flight is untouched: it still owns the slot and its stream.
		expect(h.cancelled).toEqual([]);
		expect(h.queue.getInFlight("ride-1")?.streamId).toBe(oldStream);
		expect(h.runs.get("ride-1")?.ctx.isCurrent()).toBe(true);
	});

	it("a failed launch does not block the ride from a later pump", async () => {
		const h = harness();
		h.repo.markQueued("u:ride-1", "u");
		h.repo.markRunning.mockImplementationOnce(() => {
			throw new Error("SQLITE_BUSY");
		});

		await h.queue.pump();
		await settle();
		expect(h.started).toEqual([]);
		expect(h.queue.getInFlight("u:ride-1")).toBeNull();

		await h.queue.pump();
		await settle();
		expect(h.started).toEqual(["u:ride-1"]);
		expect(h.status.get("u:ride-1")).toBe("running");
	});
});
