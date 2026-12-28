import { createMessageRepo, MessageIdConflictError } from "./messageRepo.js";
import { createThreadRepo } from "./threadRepo.js";
import { createTestDb } from "./testDb.js";
import type { TrainerMessage, UIToolCall } from "@fit-analyzer/shared";
import { describe, expect, it } from "bun:test";

const USER_A = "user-a";
const ACTIVITY_1 = "act-1";

function makeMessage(
	role: "user" | "assistant",
	content: string,
	createdAt: string,
	id?: string,
): TrainerMessage {
	return { id: id ?? crypto.randomUUID(), role, content, createdAt };
}

function makeToolCall(name: string): UIToolCall {
	return {
		id: crypto.randomUUID(),
		name,
		arguments: { foo: "bar" },
		status: "done",
		result: {
			id: crypto.randomUUID(),
			name,
			content: "result-content",
			display: null,
		},
	};
}

function seedThread(): {
	db: ReturnType<typeof createTestDb>;
	threadId: string;
	messages: ReturnType<typeof createMessageRepo>;
	threads: ReturnType<typeof createThreadRepo>;
} {
	const db = createTestDb();
	const threads = createThreadRepo(db);
	const messages = createMessageRepo(db);
	const thread = threads.create(USER_A, ACTIVITY_1, "T", null);
	return { db, threadId: thread.id, messages, threads };
}

describe("messageRepo", () => {
	describe("appendIfAbsent", () => {
		it("appends new messages and leaves existing ids untouched", () => {
			const { threadId, messages } = seedThread();
			const kept = makeMessage("user", "original", "2025-01-01T00:00:00.000Z");
			messages.insertMany(threadId, [kept]);

			const reply = makeMessage("assistant", "hi", "2025-01-01T00:00:01.000Z");
			const inserted = messages.appendIfAbsent(threadId, [
				{ ...kept, content: "edited copy" },
				reply,
			]);

			expect(inserted).toEqual([reply.id]);
			const all = messages.getAll(threadId);
			expect(all.map((m) => [m.id, m.content])).toEqual([
				[kept.id, "original"],
				[reply.id, "hi"],
			]);
		});

		it("persists tool calls on an appended reply", () => {
			const { threadId, messages } = seedThread();
			const toolCall = makeToolCall("zone_analysis");
			const reply: TrainerMessage = {
				...makeMessage("assistant", "", "2025-01-01T00:00:01.000Z"),
				toolCalls: [toolCall],
			};

			messages.appendIfAbsent(threadId, [reply]);

			expect(messages.getAll(threadId)[0]?.toolCalls).toEqual([toolCall]);
		});
	});

	describe("insertMany + getAll", () => {
		it("inserts and retrieves all messages in ascending order", () => {
			const { threadId, messages } = seedThread();

			const inserted = [
				makeMessage("user", "hello", "2025-01-01T00:00:00.000Z"),
				makeMessage("assistant", "hi there", "2025-01-01T00:00:01.000Z"),
				makeMessage("user", "how are you", "2025-01-01T00:00:02.000Z"),
			];
			messages.insertMany(threadId, inserted);

			const all = messages.getAll(threadId);
			expect(all).toHaveLength(3);
			expect(all[0].content).toBe("hello");
			expect(all[2].content).toBe("how are you");
		});

		it("preserves tool calls through insert and retrieve", () => {
			const { threadId, messages } = seedThread();

			const tc = makeToolCall("zone_analysis");
			messages.insertMany(threadId, [
				{
					id: "msg-tc",
					role: "assistant",
					content: "calling tool",
					createdAt: "2025-01-01T00:00:00.000Z",
					toolCalls: [tc],
				},
			]);

			const all = messages.getAll(threadId);
			expect(all).toHaveLength(1);
			expect(all[0].toolCalls).toHaveLength(1);
			expect(all[0].toolCalls?.[0].name).toBe("zone_analysis");
			expect(all[0].toolCalls?.[0].arguments).toEqual({ foo: "bar" });
		});
	});

	describe("getPage", () => {
		it("returns the latest page when no cursor is given", () => {
			const { threadId, messages } = seedThread();

			const msgs: TrainerMessage[] = [];
			for (let i = 0; i < 25; i++) {
				msgs.push(
					makeMessage(
						i % 2 === 0 ? "user" : "assistant",
						`msg ${i}`,
						new Date(2025, 0, 1, 0, 0, i).toISOString(),
					),
				);
			}
			messages.insertMany(threadId, msgs);

			const page = messages.getPage(threadId, null, 10);
			expect(page.messages).toHaveLength(10);
			expect(page.hasMore).toBe(true);
			expect(page.total).toBe(25);
			// Ascending order — oldest of the page first
			expect(page.messages[0].content).toBe("msg 15");
			expect(page.messages[9].content).toBe("msg 24");
		});

		it("returns an older page when a cursor is given", () => {
			const { threadId, messages } = seedThread();

			const msgs: TrainerMessage[] = [];
			for (let i = 0; i < 25; i++) {
				msgs.push(
					makeMessage(
						i % 2 === 0 ? "user" : "assistant",
						`msg ${i}`,
						new Date(2025, 0, 1, 0, 0, i).toISOString(),
					),
				);
			}
			messages.insertMany(threadId, msgs);

			const firstPage = messages.getPage(threadId, null, 10);
			expect(firstPage.nextCursor).not.toBeNull();

			const secondPage = messages.getPage(threadId, firstPage.nextCursor, 10);
			expect(secondPage.messages).toHaveLength(10);
			expect(secondPage.hasMore).toBe(true);
			expect(secondPage.messages[0].content).toBe("msg 5");
			expect(secondPage.messages[9].content).toBe("msg 14");
		});

		it("returns the last page with hasMore=false", () => {
			const { threadId, messages } = seedThread();

			const msgs: TrainerMessage[] = [];
			for (let i = 0; i < 5; i++) {
				msgs.push(
					makeMessage(
						i % 2 === 0 ? "user" : "assistant",
						`msg ${i}`,
						new Date(2025, 0, 1, 0, 0, i).toISOString(),
					),
				);
			}
			messages.insertMany(threadId, msgs);

			const page = messages.getPage(threadId, null, 10);
			expect(page.messages).toHaveLength(5);
			expect(page.hasMore).toBe(false);
			expect(page.nextCursor).toBeNull();
			expect(page.total).toBe(5);
		});

		it("returns empty page for a thread with no messages", () => {
			const { threadId, messages } = seedThread();

			const page = messages.getPage(threadId, null, 10);
			expect(page.messages).toEqual([]);
			expect(page.hasMore).toBe(false);
			expect(page.nextCursor).toBeNull();
			expect(page.total).toBe(0);
		});
	});

	describe("append order", () => {
		it("puts an appended message last even when the client's clock is behind", () => {
			const { threadId, messages } = seedThread();
			messages.appendIfAbsent(threadId, [
				makeMessage("assistant", "answer", "2025-01-01T00:01:00.000Z", "a"),
			]);
			messages.appendIfAbsent(threadId, [
				makeMessage("user", "next", "2025-01-01T00:00:30.000Z", "b"),
			]);

			expect(messages.getAll(threadId).map((m) => m.id)).toEqual(["a", "b"]);
		});

		it("keeps the given order for messages with the same timestamp", () => {
			const { threadId, messages } = seedThread();
			const at = "2025-01-01T00:00:00.000Z";
			messages.appendIfAbsent(threadId, [
				makeMessage("user", "question", at, "z"),
				makeMessage("assistant", "analysis", at, "a"),
			]);

			expect(messages.getAll(threadId).map((m) => m.id)).toEqual(["z", "a"]);
		});

		it("rejects an id that belongs to another thread and leaves that thread alone", () => {
			const { threadId, messages, threads } = seedThread();
			const foreign = threads.create("user-b", ACTIVITY_1, "B", null);
			messages.appendIfAbsent(foreign.id, [
				makeMessage("user", "theirs", "2025-01-01T00:00:00.000Z", "taken"),
			]);

			expect(() =>
				messages.appendIfAbsent(threadId, [
					makeMessage("user", "first", "2025-01-01T00:00:00.000Z", "free"),
					makeMessage("user", "mine", "2025-01-01T00:00:00.000Z", "taken"),
				]),
			).toThrow(MessageIdConflictError);
			expect(messages.count(threadId)).toBe(0);
			expect(messages.getAll(foreign.id)[0]?.content).toBe("theirs");
		});
	});

	describe("insertReply", () => {
		it("stores a late reply under its question, not after the next one", () => {
			const { threadId, messages } = seedThread();
			messages.appendIfAbsent(threadId, [
				makeMessage("user", "first", "2025-01-01T00:00:00.000Z", "q1"),
				makeMessage("user", "second", "2025-01-01T00:00:10.000Z", "q2"),
			]);

			messages.insertReply(
				threadId,
				makeMessage("assistant", "partial", "2025-01-01T00:00:20.000Z", "a1"),
				"q1",
			);

			expect(messages.getAll(threadId).map((m) => m.id)).toEqual([
				"q1",
				"a1",
				"q2",
			]);
		});
	});

	it("orders a late reply before the next question whatever the client's clock says", () => {
		// The ids sort against the conversation, so a tie would show.
		const { threadId, messages } = seedThread();
		const behind = "2025-01-01T00:00:00.000Z";
		messages.appendIfAbsent(threadId, [
			makeMessage("assistant", "answer", "2025-01-01T00:01:00.000Z", "z-a1"),
		]);
		messages.appendIfAbsent(threadId, [
			makeMessage("user", "second", behind, "y-q2"),
		]);
		messages.appendIfAbsent(threadId, [
			makeMessage("user", "third", behind, "a-q3"),
		]);
		messages.insertReply(
			threadId,
			makeMessage("assistant", "partial", "2025-01-01T00:01:05.000Z", "x-a2"),
			"y-q2",
		);
		const order = ["z-a1", "y-q2", "x-a2", "a-q3"];

		expect(messages.getAll(threadId).map((m) => m.id)).toEqual(order);

		const paged: string[] = [];
		let cursor: string | null = null;
		do {
			const page = messages.getPage(threadId, cursor, 1);
			paged.unshift(...page.messages.map((m) => m.id));
			cursor = page.nextCursor;
		} while (cursor);
		expect(paged).toEqual(order);

		expect(messages.truncateAfter(USER_A, threadId, "x-a2")).toBe(1);
		expect(messages.getAll(threadId).map((m) => m.id)).toEqual(
			order.slice(0, 3),
		);
	});

	describe("truncateAfter", () => {
		function seedConversation() {
			const seeded = seedThread();
			seeded.messages.insertMany(seeded.threadId, [
				makeMessage("user", "q1", "2025-01-01T00:00:00.000Z", "q1"),
				makeMessage("assistant", "a1", "2025-01-01T00:00:01.000Z", "a1"),
				makeMessage("user", "q2", "2025-01-01T00:00:02.000Z", "q2"),
				makeMessage("assistant", "a2", "2025-01-01T00:00:03.000Z", "a2"),
			]);
			return seeded;
		}

		it("deletes everything after the message and keeps the message", () => {
			const { threadId, messages } = seedConversation();

			expect(messages.truncateAfter(USER_A, threadId, "a1")).toBe(2);
			expect(messages.getAll(threadId).map((m) => m.id)).toEqual(["q1", "a1"]);
		});

		it("does nothing for another user, an unknown message or a message of another thread", () => {
			const { threadId, messages, threads } = seedConversation();
			const other = threads.create(USER_A, ACTIVITY_1, "Other", null);
			messages.insertMany(other.id, [
				makeMessage("user", "x", "2020-01-01T00:00:00.000Z", "x"),
			]);

			expect(messages.truncateAfter("user-b", threadId, "q1")).toBe(0);
			expect(messages.truncateAfter(USER_A, threadId, "missing")).toBe(0);
			expect(messages.truncateAfter(USER_A, threadId, "x")).toBe(0);
			expect(messages.count(threadId)).toBe(4);
		});
	});

	describe("deleteMessage", () => {
		it("deletes one message, only for the owner of the thread", () => {
			const { threadId, messages } = seedThread();
			messages.insertMany(threadId, [
				makeMessage("user", "q", "2025-01-01T00:00:00.000Z", "q"),
				makeMessage("assistant", "a", "2025-01-01T00:00:01.000Z", "a"),
			]);

			expect(messages.deleteMessage("user-b", threadId, "a")).toBe(false);
			expect(messages.count(threadId)).toBe(2);
			expect(messages.deleteMessage(USER_A, threadId, "a")).toBe(true);
			expect(messages.getAll(threadId).map((m) => m.id)).toEqual(["q"]);
		});
	});

	describe("count", () => {
		it("counts messages in a thread", () => {
			const { threadId, messages } = seedThread();

			messages.insertMany(threadId, [
				makeMessage("user", "a", "2025-01-01T00:00:00.000Z"),
				makeMessage("assistant", "b", "2025-01-01T00:00:01.000Z"),
				makeMessage("user", "c", "2025-01-01T00:00:02.000Z"),
			]);

			expect(messages.count(threadId)).toBe(3);
		});

		it("returns 0 for a thread with no messages", () => {
			const { threadId, messages } = seedThread();
			expect(messages.count(threadId)).toBe(0);
		});
	});
});
