import { describe, expect, it } from "bun:test";
import { createTestDb } from "./testDb.js";
import { createPlanRefreshLogRepo } from "./planRefreshLogRepo.js";

const USER_A = "user-a";
const USER_B = "user-b";

function setup() {
	const db = createTestDb();
	return { repo: createPlanRefreshLogRepo(db) };
}

describe("planRefreshLogRepo", () => {
	it("stores one entry per Plan week and updates it in place", () => {
		const { repo } = setup();
		const first = repo.upsert(USER_A, {
			weekKey: "2026-W50",
			weekStart: "2026-12-07",
			summary: "First summary",
			toolCalls: [],
		});
		expect(repo.list(USER_A)).toHaveLength(1);

		const second = repo.upsert(USER_A, {
			weekKey: "2026-W50",
			weekStart: "2026-12-07",
			summary: "Updated summary",
			toolCalls: [
				{
					id: "tc-1",
					name: "sync_training_plan",
					arguments: {},
					status: "done",
					result: {
						id: "tc-1",
						name: "sync_training_plan",
						content: "Created 2 planned workout(s)",
						display: { targets: [], primary: null, errors: [] },
					},
				},
			],
		});
		expect(second.id).toBe(first.id);
		const entries = repo.list(USER_A);
		expect(entries).toHaveLength(1);
		expect(entries[0].summary).toBe("Updated summary");
		expect(entries[0].toolCalls).toHaveLength(1);
		expect(entries[0].toolCalls[0].name).toBe("sync_training_plan");
	});

	it("keeps entries per user and newest Plan week first", () => {
		const { repo } = setup();
		repo.upsert(USER_A, {
			weekKey: "2026-W49",
			weekStart: "2026-11-30",
			summary: "Older",
			toolCalls: [],
		});
		repo.upsert(USER_A, {
			weekKey: "2026-W50",
			weekStart: "2026-12-07",
			summary: "Newer",
			toolCalls: [],
		});
		repo.upsert(USER_B, {
			weekKey: "2026-W50",
			weekStart: "2026-12-07",
			summary: "Other user",
			toolCalls: [],
		});

		expect(repo.list(USER_A).map((e) => e.weekKey)).toEqual([
			"2026-W50",
			"2026-W49",
		]);
		expect(repo.list(USER_B).map((e) => e.summary)).toEqual(["Other user"]);
	});
});
