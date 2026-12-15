import { describe, expect, it } from "bun:test";
import { createTestDb } from "../testDb.js";
import { createTrainingNotesRepo } from "../trainingNotesRepo.js";
import { createRecordTrainingNoteHandler } from "./recordTrainingNote.js";
import { hasFilingCandidate } from "../analysisNoteFiling.js";

const USER = "user-a";
const TODAY = "2026-12-15";

function setup() {
	const db = createTestDb();
	const repo = createTrainingNotesRepo(db);
	const handler = createRecordTrainingNoteHandler(repo, () => TODAY);
	return { repo, handler };
}

describe("record_training_note", () => {
	it("files coach feedback and constraints without overwriting anything", async () => {
		const { repo, handler } = setup();
		const feedback = await handler(
			{
				type: "feedback",
				text: "Prefers longer warmups",
				untilDate: "2026-12-31",
			},
			{ userId: USER },
		);
		expect(feedback.content).toBe("Saved");
		expect(feedback.display).toBeNull();

		const constraint = await handler(
			{ type: "constraint", text: "No riding before 7am" },
			{ userId: USER },
		);
		expect(constraint.content).toBe("Saved");

		const notes = repo.list(USER);
		expect(notes).toHaveLength(2);
		expect(notes.every((n) => n.author === "coach")).toBe(true);
		expect(notes.every((n) => n.writtenDate === TODAY)).toBe(true);
	});

	it("upserts the current Plan week's narrative in place", async () => {
		const { repo, handler } = setup();
		const first = await handler(
			{ type: "narrative", text: "Week started easy." },
			{ userId: USER },
		);
		const second = await handler(
			{ type: "narrative", text: "Week ended with a strong ride." },
			{ userId: USER },
		);
		expect(first.content).toBe("Saved");
		expect(second.content).toBe("Saved");
		const narratives = repo.list(USER).filter((n) => n.type === "narrative");
		expect(narratives).toHaveLength(1);
		expect(narratives[0].text).toBe("Week ended with a strong ride.");
		expect(narratives[0].weekKey).toBe("2026-W51");
	});

	it("rejects untilDate on narrative notes without creating or updating one", async () => {
		const { repo, handler } = setup();
		const rejected = await handler(
			{
				type: "narrative",
				text: "Week started easy.",
				untilDate: "2026-12-31",
			},
			{ userId: USER },
		);
		expect(rejected.content).toBe("Not saved");
		expect(repo.list(USER)).toHaveLength(0);

		repo.create(USER, {
			type: "narrative",
			text: "Week started easy.",
			author: "coach",
			writtenDate: "2026-12-15",
			weekKey: "2026-W51",
		});
		const update = await handler(
			{
				type: "narrative",
				text: "Week ended with a strong ride.",
				untilDate: "2026-12-31",
			},
			{ userId: USER },
		);
		expect(update.content).toBe("Not saved");
		const narratives = repo.list(USER).filter((n) => n.type === "narrative");
		expect(narratives).toHaveLength(1);
		expect(narratives[0].text).toBe("Week started easy.");
	});

	it("reports not saved for invalid args or an athlete-owned narrative", async () => {
		const { repo, handler } = setup();
		const invalid = await handler(
			{ type: "bogus", text: "x" },
			{ userId: USER },
		);
		expect(invalid.content).toBe("Not saved");
		const badDate = await handler(
			{ type: "feedback", text: "x", untilDate: "tomorrow" },
			{ userId: USER },
		);
		expect(badDate.content).toBe("Not saved");

		repo.create(USER, {
			type: "narrative",
			text: "Mine",
			author: "athlete",
			writtenDate: "2026-12-15",
			weekKey: "2026-W51",
		});
		const refused = await handler(
			{ type: "narrative", text: "Coach rewrite" },
			{ userId: USER },
		);
		expect(refused.content).toBe("Not saved");
		const narrative = repo.list(USER).find((n) => n.type === "narrative");
		expect(narrative?.text).toBe("Mine");
	});
});

describe("hasFilingCandidate", () => {
	it("skips empty reports or reports with no feedback sections", () => {
		expect(hasFilingCandidate("")).toBe(false);
		expect(hasFilingCandidate("## Overview\nRide summary.")).toBe(false);
		expect(hasFilingCandidate("## Suggestions\n\n")).toBe(false);
	});

	it("detects a feedback-bearing analysis report", () => {
		const report = [
			"## Overview",
			"Steady endurance ride.",
			"",
			"## Suggestions",
			"- Keep the long warmups; they work well.",
		].join("\n");
		expect(hasFilingCandidate(report)).toBe(true);
	});
});
