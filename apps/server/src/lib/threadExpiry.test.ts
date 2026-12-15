import { describe, expect, it } from "bun:test";
import { createTestDb } from "./testDb.js";
import { createThreadRepo } from "./threadRepo.js";
import { createMessageRepo } from "./messageRepo.js";
import { COACH_THREAD_TTL_MS, expireCoachThreads } from "./threadExpiry.js";

const NOW = new Date("2026-12-15T12:00:00.000Z");

function setUpdatedAt(
	db: ReturnType<typeof createTestDb>,
	threadId: string,
	updatedAt: Date,
) {
	db.prepare("UPDATE trainer_chats SET updated_at = ? WHERE id = ?").run(
		updatedAt.toISOString(),
		threadId,
	);
}

describe("expireCoachThreads", () => {
	it("deletes Coach threads older than 24h and keeps recent ones", () => {
		const db = createTestDb();
		const threads = createThreadRepo(db);
		const messages = createMessageRepo(db);

		const oldThread = threads.create("user-a", "general", "Old", null);
		const recentThread = threads.create("user-a", "general", "Recent", null);
		messages.insertMany(oldThread.id, [
			{
				id: "m1",
				role: "user",
				content: "old message",
				createdAt: "2026-12-13T10:00:00.000Z",
			},
		]);
		setUpdatedAt(
			db,
			oldThread.id,
			new Date(NOW.getTime() - COACH_THREAD_TTL_MS - 60_000),
		);
		setUpdatedAt(
			db,
			recentThread.id,
			new Date(NOW.getTime() - COACH_THREAD_TTL_MS + 60_000),
		);

		expect(expireCoachThreads(db, { now: NOW })).toBe(1);
		expect(threads.getById("user-a", oldThread.id)).toBeNull();
		expect(messages.count(oldThread.id)).toBe(0);
		expect(threads.getById("user-a", recentThread.id)?.id).toBe(
			recentThread.id,
		);
	});

	it("leaves non-Coach activity threads untouched", () => {
		const db = createTestDb();
		const threads = createThreadRepo(db);
		const oldActivityThread = threads.create(
			"user-a",
			"activity-1",
			"Activity chat",
			null,
		);
		setUpdatedAt(
			db,
			oldActivityThread.id,
			new Date(NOW.getTime() - COACH_THREAD_TTL_MS * 2),
		);

		expect(expireCoachThreads(db, { now: NOW })).toBe(0);
		expect(threads.getById("user-a", oldActivityThread.id)?.id).toBe(
			oldActivityThread.id,
		);
	});

	it("skips expired threads with an active coach run", () => {
		const db = createTestDb();
		const threads = createThreadRepo(db);
		const oldThread = threads.create("user-a", "general", "Running", null);
		setUpdatedAt(
			db,
			oldThread.id,
			new Date(NOW.getTime() - COACH_THREAD_TTL_MS * 2),
		);

		expect(
			expireCoachThreads(db, {
				now: NOW,
				isActive: (threadId) => threadId === oldThread.id,
			}),
		).toBe(0);
		expect(threads.getById("user-a", oldThread.id)?.id).toBe(oldThread.id);
	});

	it("honors a custom TTL", () => {
		const db = createTestDb();
		const threads = createThreadRepo(db);
		const thread = threads.create("user-a", "general", "Chat", null);
		setUpdatedAt(db, thread.id, new Date(NOW.getTime() - 2 * 60 * 60 * 1000));

		expect(expireCoachThreads(db, { now: NOW })).toBe(0);
		expect(
			expireCoachThreads(db, {
				now: NOW,
				ttlMs: 60 * 60 * 1000,
			}),
		).toBe(1);
		expect(threads.getById("user-a", thread.id)).toBeNull();
	});
});
