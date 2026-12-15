import { describe, expect, it } from "bun:test";
import type {
	TrainerAttachmentRef,
	TrainerMessage,
	UIToolCall,
} from "@fit-analyzer/shared";
import type { MessagePart, UIMessage } from "@tanstack/ai";
import {
	createCoachTurnPersistence,
	userTurnFromUiMessages,
} from "./coachTurnPersistence.js";
import { createMessageRepo } from "./messageRepo.js";
import { createTestDb } from "./testDb.js";
import { createThreadRepo } from "./threadRepo.js";
import type { LoopAccumulator, LoopOutcome } from "./trainerLoopAccumulator.js";

const USER_A = "user-a";
const ACTIVITY_1 = "act-1";

function seedThread() {
	const db = createTestDb();
	const threads = createThreadRepo(db);
	const messages = createMessageRepo(db);
	const thread = threads.create(USER_A, ACTIVITY_1, "T", null);
	const persistence = createCoachTurnPersistence(messages);
	return { threadId: thread.id, messages, ...persistence };
}

function makeUserMessage(
	id: string,
	parts: MessagePart[],
	createdAt = new Date("2026-01-01T10:00:00.000Z"),
): UIMessage {
	return { id, role: "user", parts, createdAt };
}

function makeAssistantMessage(id: string): UIMessage {
	return {
		id,
		role: "assistant",
		parts: [{ type: "text", content: "answer" }],
		createdAt: new Date("2026-01-01T10:00:01.000Z"),
	};
}

function makeAttachmentRef(id: string): TrainerAttachmentRef {
	return {
		id,
		kind: "image",
		name: `${id}.png`,
		bytes: 1024,
		width: 640,
		height: 480,
		mediaType: "image/png",
	};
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

function makeAccumulator(
	overrides: Partial<LoopAccumulator> = {},
): LoopAccumulator {
	return {
		text: "",
		toolCalls: [],
		messageId: null,
		pendingToolArgs: new Map(),
		...overrides,
	};
}

const FINISHED: LoopOutcome = { type: "finished" };

describe("userTurnFromUiMessages", () => {
	it("returns the last user message with joined text and attachment refs", () => {
		const earlier = makeUserMessage("msg-earlier", [
			{ type: "text", content: "old question" },
		]);
		const attachment = makeAttachmentRef("att-1");
		const latest = makeUserMessage("msg-latest", [
			{ type: "text", content: "why was my " },
			{ type: "text", content: "power low?" },
			{
				type: "image",
				source: { type: "url", value: "https://example.test/att-1" },
				metadata: { attachment },
			},
		]);

		const turn = userTurnFromUiMessages([
			earlier,
			makeAssistantMessage("msg-answer"),
			latest,
		]);

		expect(turn).toEqual({
			id: "msg-latest",
			role: "user",
			content: "why was my power low?",
			createdAt: "2026-01-01T10:00:00.000Z",
			attachments: [attachment],
		});
	});

	it("picks the user turn before a trailing assistant message", () => {
		const turn = userTurnFromUiMessages([
			makeUserMessage("msg-user", [{ type: "text", content: "question" }]),
			makeAssistantMessage("msg-answer"),
		]);

		expect(turn?.id).toBe("msg-user");
		expect(turn?.content).toBe("question");
	});

	it("returns null when the history has no user message", () => {
		expect(userTurnFromUiMessages([makeAssistantMessage("msg-answer")])).toBe(
			null,
		);
		expect(userTurnFromUiMessages([])).toBe(null);
	});

	it("returns null for a user message with neither text nor attachments", () => {
		const turn = userTurnFromUiMessages([makeUserMessage("msg-empty", [])]);

		expect(turn).toBe(null);
	});

	it("accepts a createdAt that arrived over JSON as a string", () => {
		const message = makeUserMessage("msg-json", [
			{ type: "text", content: "question" },
		]);
		// The client sends UIMessages over JSON, which turns the Date into an
		// ISO string before the server ever sees it.
		const transported = JSON.parse(JSON.stringify(message)) as UIMessage;

		expect((transported as { createdAt?: unknown }).createdAt).toBe(
			"2026-01-01T10:00:00.000Z",
		);
		expect(userTurnFromUiMessages([transported])?.createdAt).toBe(
			"2026-01-01T10:00:00.000Z",
		);
	});
});

describe("persistCoachReply", () => {
	it("stores trimmed text and tool calls under the accumulated message id on finish", () => {
		const { threadId, messages, persistCoachReply } = seedThread();
		const toolCall = makeToolCall("zone_analysis");
		const result = makeAccumulator({
			text: "  Nice ride.  ",
			toolCalls: [toolCall],
			messageId: "msg-coach",
		});

		persistCoachReply(threadId, null, result, FINISHED);

		const stored = messages.getAll(threadId);
		expect(stored).toHaveLength(1);
		expect(stored[0]).toMatchObject({
			id: "msg-coach",
			role: "assistant",
			content: "Nice ride.",
		});
		expect(stored[0].toolCalls).toEqual([toolCall]);
	});

	it("stores the partial text on error", () => {
		const { threadId, messages, persistCoachReply } = seedThread();
		const result = makeAccumulator({
			text: "Your power was",
			messageId: "msg-coach",
		});

		persistCoachReply(threadId, null, result, {
			type: "error",
			message: "provider failed",
		});

		const stored = messages.getAll(threadId);
		expect(stored).toHaveLength(1);
		expect(stored[0].content).toBe("Your power was");
	});

	it("stores the partial text when the run is aborted", () => {
		const { threadId, messages, persistCoachReply } = seedThread();
		const result = makeAccumulator({
			text: "Your power was",
			messageId: "msg-coach",
		});

		persistCoachReply(threadId, null, result, { type: "aborted" });

		const stored = messages.getAll(threadId);
		expect(stored).toHaveLength(1);
		expect(stored[0].content).toBe("Your power was");
	});

	it("stores nothing when there is no text and no tool calls", () => {
		const { threadId, messages, persistCoachReply } = seedThread();
		const result = makeAccumulator({ text: "   ", messageId: "msg-coach" });

		persistCoachReply(threadId, null, result, FINISHED);

		expect(messages.getAll(threadId)).toEqual([]);
	});

	it("sorts the reply after the user turn, even when the turn is in the future", () => {
		const { threadId, messages, persistCoachReply } = seedThread();
		const userTurn: TrainerMessage = {
			id: "msg-user",
			role: "user",
			content: "question",
			createdAt: "2999-01-01T00:00:00.000Z",
		};
		messages.appendIfAbsent(threadId, [userTurn]);

		const result = makeAccumulator({ text: "answer", messageId: "msg-coach" });
		persistCoachReply(threadId, userTurn, result, FINISHED);

		const stored = messages.getAll(threadId);
		expect(stored.map((m) => m.id)).toEqual(["msg-user", "msg-coach"]);
		expect(Date.parse(stored[1].createdAt)).toBeGreaterThan(
			Date.parse(userTurn.createdAt),
		);
	});

	it("stores the same reply only once when appended twice", () => {
		const { threadId, messages, persistCoachReply } = seedThread();
		const result = makeAccumulator({ text: "answer", messageId: "msg-coach" });

		persistCoachReply(threadId, null, result, FINISHED);
		persistCoachReply(threadId, null, result, FINISHED);

		expect(messages.count(threadId)).toBe(1);
	});
});
