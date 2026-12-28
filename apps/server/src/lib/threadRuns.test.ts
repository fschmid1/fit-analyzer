import { describe, expect, it } from "bun:test";
import { createThreadRuns } from "./threadRuns.js";

function setup() {
	const cancelled: string[] = [];
	return {
		cancelled,
		runs: createThreadRuns((streamId) => cancelled.push(streamId)),
	};
}

describe("threadRuns", () => {
	it("keeps the reply of a run the athlete stopped", () => {
		const { cancelled, runs } = setup();
		const run = runs.begin("s1", "user-a", "t1", "q1");

		expect(runs.stop("user-a", "s1")).toBe(true);
		expect(cancelled).toEqual(["s1"]);
		expect(run.stopped).toBe(true);
		expect(runs.settle(run, "a1")).toBe(true);
	});

	it("does not stop another user's run", () => {
		const { cancelled, runs } = setup();
		const run = runs.begin("s1", "user-a", "t1", "q1");

		expect(runs.stop("user-b", "s1")).toBe(false);
		expect(cancelled).toEqual([]);
		expect(run.stopped).toBe(false);
	});

	it("drops the reply of a stopped run when its thread is cut before it settles", () => {
		const { runs } = setup();
		const run = runs.begin("s1", "user-a", "t1", "q1");
		const other = runs.begin("s2", "user-a", "t2", "q2");
		runs.stop("user-a", "s1");
		runs.discardThread("t1");

		expect(runs.settle(run, "a1")).toBe(false);
		expect(runs.settle(other, "a2")).toBe(true);
	});

	it("supersedes a run answering the same question", () => {
		const { cancelled, runs } = setup();
		const first = runs.begin("s1", "user-a", "t1", "q1");
		const second = runs.begin("s2", "user-a", "t1", "q1");

		expect(cancelled).toEqual(["s1"]);
		expect(runs.settle(first, "a1")).toBe(false);
		expect(runs.settle(second, "a2")).toBe(true);
	});

	it("does not bring back a reply that was deleted before it was stored", () => {
		const { runs } = setup();
		const run = runs.begin("s1", "user-a", "t1", "q1");
		runs.messageDeleted("t1", "a1");

		expect(runs.settle(run, "a1")).toBe(false);
	});
});
