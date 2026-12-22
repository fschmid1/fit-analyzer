import { describe, expect, it } from "bun:test";
import { createTestDb } from "./testDb.js";
import {
	createCoachTriggerRepo,
	type CoachTrigger,
} from "./coachTriggerRepo.js";
import { createCoachTriggerQueue } from "./coachTriggerQueue.js";

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

function setup() {
	const db = createTestDb();
	const repo = createCoachTriggerRepo(db);
	return { db, repo };
}

function enqueue(
	repo: ReturnType<typeof createCoachTriggerRepo>,
	userId: string,
	key: string,
	createdAt: string,
	nextAttemptAt: string | null = null,
) {
	return repo.insertOrReArm({
		userId,
		kind: "ride_debrief",
		dedupeKey: key,
		payload: { rideKey: key },
		createdAt,
		nextAttemptAt,
	}).trigger;
}

describe("coachTriggerQueue", () => {
	it("runs oldest due triggers up to one per user and two total", async () => {
		const { repo } = setup();
		enqueue(repo, "u1", "u1-old", "2026-12-16T08:00:00.000Z");
		enqueue(repo, "u1", "u1-new", "2026-12-16T08:02:00.000Z");
		enqueue(repo, "u2", "u2-a", "2026-12-16T08:01:00.000Z");
		enqueue(repo, "u3", "u3-a", "2026-12-16T08:03:00.000Z");

		const started: string[] = [];
		const runs = new Map<string, () => void>();
		const queue = createCoachTriggerQueue({
			triggerRepo: repo,
			now: () => new Date("2026-12-16T09:00:00.000Z"),
			run: (trigger) =>
				new Promise<void>((resolve) => {
					started.push(trigger.dedupeKey);
					runs.set(trigger.dedupeKey, resolve);
				}),
		});

		await queue.pump();
		await settle();
		expect(started).toEqual(["u1-old", "u2-a"]);
		expect(queue.getInFlightCount()).toBe(2);

		runs.get("u1-old")?.();
		await settle();
		expect(started).toEqual(["u1-old", "u2-a", "u1-new"]);

		runs.get("u2-a")?.();
		await settle();
		expect(started).toEqual(["u1-old", "u2-a", "u1-new", "u3-a"]);
	});

	it("respects next_attempt_at and pumps backoff retries without a new enqueue", async () => {
		const { repo } = setup();
		const trigger = enqueue(
			repo,
			"u1",
			"retry",
			"2026-12-16T08:00:00.000Z",
			"2026-12-16T09:15:00.000Z",
		);
		let clock = new Date("2026-12-16T09:00:00.000Z");
		const started: string[] = [];
		const queue = createCoachTriggerQueue({
			triggerRepo: repo,
			now: () => clock,
			run: async (t) => {
				started.push(t.dedupeKey);
			},
		});

		await queue.pump();
		await settle();
		expect(started).toEqual([]);

		clock = new Date("2026-12-16T09:15:00.000Z");
		await queue.pump();
		await settle();
		expect(started).toEqual(["retry"]);
		expect(repo.getById(trigger.id)?.status).toBe("running");
	});

	it("never leaks an unhandled rejection when a run throws", async () => {
		const { repo } = setup();
		const trigger = enqueue(repo, "u1", "boom", "2026-12-16T08:00:00.000Z");
		const queue = createCoachTriggerQueue({
			triggerRepo: repo,
			now: () => new Date("2026-12-16T09:00:00.000Z"),
			run: async () => {
				throw new Error("boom");
			},
		});
		await queue.pump();
		await settle();
		await settle();
		const row = repo.getById(trigger.id);
		expect(row?.status).toBe("failed");
		expect(row?.outcome).toContain("boom");
	});
});
