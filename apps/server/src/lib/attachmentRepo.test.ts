import { createAttachmentRepo } from "./attachmentRepo.js";
import { createMessageRepo } from "./messageRepo.js";
import { createThreadRepo } from "./threadRepo.js";
import { createTestDb } from "./testDb.js";
import type {
	TrainerAttachmentRef,
	TrainerMessage,
} from "@fit-analyzer/shared";
import { describe, expect, it } from "bun:test";

const USER_A = "user-a";
const ACTIVITY_1 = "act-1";

function makeRef(id: string): TrainerAttachmentRef {
	return {
		id,
		kind: "image",
		name: "photo.jpg",
		bytes: 1024,
		width: 800,
		height: 600,
		mediaType: "image/jpeg",
	};
}

function makeMessage(
	role: "user" | "assistant",
	content: string,
	createdAt: string,
	attachments?: TrainerAttachmentRef[],
): TrainerMessage {
	const msg: TrainerMessage = {
		id: crypto.randomUUID(),
		role,
		content,
		createdAt,
	};
	if (attachments && attachments.length > 0) msg.attachments = attachments;
	return msg;
}

function seed(): {
	db: ReturnType<typeof createTestDb>;
	threadId: string;
	messages: ReturnType<typeof createMessageRepo>;
	attachments: ReturnType<typeof createAttachmentRepo>;
	threads: ReturnType<typeof createThreadRepo>;
} {
	const db = createTestDb();
	const threads = createThreadRepo(db);
	const messages = createMessageRepo(db);
	const attachments = createAttachmentRepo(db);
	const thread = threads.create(USER_A, ACTIVITY_1, "T", null);
	return { db, threadId: thread.id, messages, attachments, threads };
}

describe("attachmentRepo", () => {
	it("stores and retrieves attachment bytes scoped to owner", () => {
		const { attachments } = seed();
		const data = new Uint8Array([1, 2, 3, 4]);
		attachments.create({
			id: "att-1",
			userId: USER_A,
			kind: "image",
			name: "photo.jpg",
			mediaType: "image/jpeg",
			width: 800,
			height: 600,
			data,
		});

		const row = attachments.getById("att-1", USER_A);
		expect(row).not.toBeNull();
		expect(row?.bytes).toBe(4);
		expect(Array.from(row?.data ?? [])).toEqual([1, 2, 3, 4]);

		// Another user cannot read it
		expect(attachments.getById("att-1", "user-b")).toBeNull();
	});

	function store(
		attachments: ReturnType<typeof createAttachmentRepo>,
		id: string,
	) {
		attachments.create({
			id,
			userId: USER_A,
			kind: "image",
			name: `${id}.jpg`,
			mediaType: "image/jpeg",
			width: 10,
			height: 10,
			data: new Uint8Array([1]),
		});
	}

	it("GC deletes expired attachments whose last message is gone", () => {
		const { db, threadId, messages, attachments } = seed();
		for (const id of ["att-keep", "att-orphan"]) store(attachments, id);
		db.exec(
			"UPDATE trainer_attachments SET created_at = datetime('now', '-25 hours')",
		);
		const kept = makeMessage("user", "a", "2025-01-01T00:00:00.000Z", [
			makeRef("att-keep"),
		]);
		const dropped = makeMessage("user", "b", "2025-01-01T00:00:01.000Z", [
			makeRef("att-orphan"),
		]);
		messages.insertMany(threadId, [kept, dropped]);

		messages.deleteMessage(USER_A, threadId, dropped.id);

		expect(attachments.getById("att-keep", USER_A)).not.toBeNull();
		expect(attachments.getById("att-orphan", USER_A)).toBeNull();
	});

	it("GC spares unreferenced uploads during their first 24 hours", () => {
		const { db, attachments } = seed();
		for (const id of ["att-new", "att-recent", "att-old"])
			store(attachments, id);
		db.exec(`
			UPDATE trainer_attachments SET created_at = datetime('now', '-23 hours') WHERE id = 'att-recent';
			UPDATE trainer_attachments SET created_at = datetime('now', '-25 hours') WHERE id = 'att-old';
		`);

		attachments.deleteUnreferenced();

		expect(attachments.getById("att-new", USER_A)).not.toBeNull();
		expect(attachments.getById("att-recent", USER_A)).not.toBeNull();
		expect(attachments.getById("att-old", USER_A)).toBeNull();
	});

	it("GC keeps blobs referenced by other threads (fork shares by reference)", () => {
		const { db, threadId, threads, messages, attachments } = seed();
		store(attachments, "att-shared");
		db.exec(
			"UPDATE trainer_attachments SET created_at = datetime('now', '-25 hours')",
		);
		const at = "2025-01-01T00:00:00.000Z";
		messages.insertMany(threadId, [
			makeMessage("user", "source", at, [makeRef("att-shared")]),
		]);
		const forkId = crypto.randomUUID();
		threads.insertWithId(forkId, USER_A, ACTIVITY_1, "Fork", null);
		messages.insertMany(forkId, [
			makeMessage("user", "fork copy", at, [makeRef("att-shared")]),
		]);

		threads.delete(USER_A, threadId);

		expect(attachments.getById("att-shared", USER_A)).not.toBeNull();
	});
});
