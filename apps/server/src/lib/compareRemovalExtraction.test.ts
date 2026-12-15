import { describe, expect, it, mock } from "bun:test";
import { createTestDb } from "./testDb.js";
import { createThreadRepo } from "./threadRepo.js";
import { createMessageRepo } from "./messageRepo.js";
import { createTrainingNotesRepo } from "./trainingNotesRepo.js";

const db = createTestDb();
const threads = createThreadRepo(db);
const messages = createMessageRepo(db);
const repo = createTrainingNotesRepo(db);

/**
 * Simulates a hidden extraction call that writes a note and rewrites the
 * current narrative in place, then fails when `fail` is set before filing the
 * last note.
 */
let fail = false;
mock.module("./hiddenTrainingStateCall.js", () => ({
	runHiddenTrainingStateCall: async (options: { userId: string }) => {
		const { userId } = options;
		repo.create(userId, {
			type: "constraint",
			text: "Only 6 hours a week",
			author: "coach",
			writtenDate: "2026-12-15",
		});
		repo.upsertCoachNarrative(
			userId,
			"2026-W51",
			"Half-extracted narrative.",
			"2026-12-15",
		);
		if (fail) throw new Error("model down");
		repo.create(userId, {
			type: "feedback",
			text: "Long rides feel good",
			author: "coach",
			writtenDate: "2026-12-15",
		});
	},
}));

const { createTrainingStateExtractor } = await import(
	"./compareRemovalMigration.js"
);
const extractTrainingState = createTrainingStateExtractor({
	threads,
	messages,
	notes: repo,
});

function generalThread(userId: string, content: string): void {
	const thread = threads.create(userId, "general", "Chat", null);
	messages.insertMany(thread.id, [
		{
			id: `m-${userId}`,
			role: "user",
			content,
			createdAt: "2026-12-15T10:00:00.000Z",
		},
	]);
}

describe("Training state extraction", () => {
	it("restores the previous Training state when the hidden call fails", async () => {
		const userId = "user-restore";
		generalThread(userId, "The week started well.");
		repo.upsertCoachNarrative(
			userId,
			"2026-W51",
			"Coach's running narrative.",
			"2026-12-14",
		);

		fail = true;
		await expect(extractTrainingState(userId)).rejects.toThrow("model down");

		const notes = repo.list(userId);
		expect(notes).toHaveLength(1);
		expect(notes[0]?.type).toBe("narrative");
		expect(notes[0]?.text).toBe("Coach's running narrative.");
	});

	it("keeps what a successful extraction filed", async () => {
		const userId = "user-ok";
		generalThread(userId, "Only 6 hours a week.");

		fail = false;
		await extractTrainingState(userId);

		expect(
			repo
				.list(userId)
				.map((note) => note.type)
				.sort(),
		).toEqual(["constraint", "feedback", "narrative"]);
	});

	it("does nothing for an athlete without general threads", async () => {
		fail = true;
		await extractTrainingState("user-none");
		expect(repo.list("user-none")).toHaveLength(0);
	});
});
