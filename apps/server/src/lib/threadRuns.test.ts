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
	it("drops the reply of a run whose thread is cut before it settles", () => {
		const { runs } = setup();
		const run = runs.begin("s1", "t1", "q1");
		const other = runs.begin("s2", "t2", "q2");
		runs.discardThread("t1");

		expect(runs.settle(run, "a1")).toBe(false);
		expect(runs.settle(other, "a2")).toBe(true);
	});

	it("supersedes a run answering the same question", () => {
		const { cancelled, runs } = setup();
		const first = runs.begin("s1", "t1", "q1");
		const second = runs.begin("s2", "t1", "q1");

		expect(cancelled).toEqual(["s1"]);
		expect(runs.settle(first, "a1")).toBe(false);
		expect(runs.settle(second, "a2")).toBe(true);
	});

	it("does not bring back a reply that was deleted before it was stored", () => {
		const { runs } = setup();
		const run = runs.begin("s1", "t1", "q1");
		runs.messageDeleted("t1", "a1");

		expect(runs.settle(run, "a1")).toBe(false);
	});
});
