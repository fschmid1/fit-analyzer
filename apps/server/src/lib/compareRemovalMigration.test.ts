import { describe, expect, it } from "bun:test";
import { createTestDb } from "./testDb.js";
import { createThreadRepo } from "./threadRepo.js";
import { createMessageRepo } from "./messageRepo.js";
import {
	parseCompareThreadIds,
	runCompareRemovalMigration,
} from "./compareRemovalMigration.js";

function seed(db: ReturnType<typeof createTestDb>) {
	const threads = createThreadRepo(db);
	const messages = createMessageRepo(db);
	return { threads, messages };
}

function columns(db: ReturnType<typeof createTestDb>): string[] {
	return (
		db.prepare("PRAGMA table_info(user_settings)").all() as Array<{
			name: string;
		}>
	).map((row) => row.name);
}

describe("parseCompareThreadIds", () => {
	it("parses JSON string arrays and tolerates bad values", () => {
		expect(parseCompareThreadIds('["a","b",1]')).toEqual(["a", "b"]);
		expect(parseCompareThreadIds("not json")).toEqual([]);
		expect(parseCompareThreadIds(null)).toEqual([]);
	});
});

describe("runCompareRemovalMigration", () => {
	it("deletes only owned compare threads, drops columns, and extracts from general threads", async () => {
		const db = createTestDb();
		const { threads, messages } = seed(db);

		const compareThread = threads.create("user-a", "act-1", "Compare A", null);
		const generalThread = threads.create(
			"user-a",
			"general",
			"Coach chat",
			null,
		);
		messages.insertMany(generalThread.id, [
			{
				id: "m1",
				role: "user",
				content: "I can only train 6 hours a week.",
				createdAt: "2026-12-01T10:00:00.000Z",
			},
		]);
		const otherUsersThread = threads.create(
			"user-b",
			"act-2",
			"B compare",
			null,
		);
		messages.insertMany(compareThread.id, [
			{
				id: "m2",
				role: "user",
				content: "compare thread message",
				createdAt: "2026-12-01T10:00:00.000Z",
			},
		]);

		db.prepare(
			"INSERT INTO user_settings (user_id, compare_thread_ids, compare_enabled) VALUES (?, ?, ?)",
		).run("user-a", JSON.stringify([compareThread.id, otherUsersThread.id]), 1);
		db.prepare(
			"INSERT INTO user_settings (user_id, compare_thread_ids, compare_enabled) VALUES (?, ?, ?)",
		).run("user-b", "[]", 1);

		const extracted: string[] = [];
		await runCompareRemovalMigration(db, async (userId) => {
			extracted.push(userId);
		});

		expect(threads.getById("user-a", compareThread.id)).toBeNull();
		expect(messages.getAll(compareThread.id)).toHaveLength(0);
		expect(threads.getById("user-a", generalThread.id)?.id).toBe(
			generalThread.id,
		);
		// Listed by user-a but owned by user-b: must not be deleted.
		expect(threads.getById("user-b", otherUsersThread.id)?.id).toBe(
			otherUsersThread.id,
		);

		expect(columns(db)).not.toContain("compare_thread_ids");
		expect(columns(db)).not.toContain("compare_enabled");
		expect(extracted).toEqual(["user-a"]);

		// Second start is a no-op.
		await runCompareRemovalMigration(db, async (userId) => {
			extracted.push(`again:${userId}`);
		});
		expect(extracted).toEqual(["user-a"]);
	});

	it("logs and skips a failed per-user extraction without stopping others", async () => {
		const db = createTestDb();
		const { threads } = seed(db);
		const aGeneral = threads.create("user-a", "general", "A chat", null);
		const cGeneral = threads.create("user-c", "general", "C chat", null);
		expect(aGeneral.id).toBeTypeOf("string");
		expect(cGeneral.id).toBeTypeOf("string");
		db.prepare(
			"INSERT INTO user_settings (user_id, compare_thread_ids, compare_enabled) VALUES (?, ?, ?)",
		).run("user-a", "[]", 1);
		db.prepare(
			"INSERT INTO user_settings (user_id, compare_thread_ids, compare_enabled) VALUES (?, ?, ?)",
		).run("user-c", "[]", 1);

		const extracted: string[] = [];
		const originalError = console.error;
		console.error = () => {};
		try {
			await runCompareRemovalMigration(db, async (userId) => {
				if (userId === "user-a") throw new Error("model down");
				extracted.push(userId);
			});
		} finally {
			console.error = originalError;
		}

		expect(extracted).toEqual(["user-c"]);
		expect(columns(db)).not.toContain("compare_thread_ids");
	});
});
