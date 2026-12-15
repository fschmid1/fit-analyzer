import { describe, expect, it } from "bun:test";
import { createTestDb } from "./testDb.js";
import { createTrainingNotesRepo } from "./trainingNotesRepo.js";
import { formatTrainingStateGuidance } from "./trainingStateGuidance.js";

const USER_A = "user-a";
const USER_B = "user-b";

function setup() {
	const db = createTestDb();
	const repo = createTrainingNotesRepo(db);
	return { db, repo };
}

describe("trainingNotesRepo", () => {
	it("creates, lists, updates and deletes notes per user", () => {
		const { repo } = setup();
		const note = repo.create(USER_A, {
			type: "constraint",
			text: "  Knee injury until March  ",
			untilDate: "2026-03-31",
			author: "athlete",
			writtenDate: "2026-02-01",
		});
		expect(note.text).toBe("Knee injury until March");
		expect(note.author).toBe("athlete");
		expect(note.untilDate).toBe("2026-03-31");
		expect(note.writtenDate).toBe("2026-02-01");

		expect(repo.list(USER_A)).toHaveLength(1);
		expect(repo.list(USER_B)).toHaveLength(0);
		expect(repo.getById(USER_B, note.id)).toBeNull();

		const updated = repo.update(USER_A, note.id, {
			text: "Knee injury — swimming only",
			untilDate: null,
		});
		expect(updated?.text).toBe("Knee injury — swimming only");
		expect(updated?.untilDate).toBeNull();

		expect(repo.delete(USER_B, note.id)).toBe(false);
		expect(repo.delete(USER_A, note.id)).toBe(true);
		expect(repo.list(USER_A)).toHaveLength(0);
	});

	it("upserts one coach narrative per Plan week in place", () => {
		const { repo } = setup();
		const first = repo.upsertCoachNarrative(
			USER_A,
			"2026-W50",
			"Started the week tired.",
			"2026-12-07",
		);
		const second = repo.upsertCoachNarrative(
			USER_A,
			"2026-W50",
			"Finished the week strong.",
			"2026-12-15",
		);
		expect(second?.id).toBe(first?.id);
		expect(second?.text).toBe("Finished the week strong.");
		expect(repo.list(USER_A)).toHaveLength(1);
	});

	it("never overwrites an athlete-authored narrative", () => {
		const { repo } = setup();
		const athlete = repo.create(USER_A, {
			type: "narrative",
			text: "My own note",
			author: "athlete",
			writtenDate: "2026-12-15",
			weekKey: "2026-W50",
		});
		const result = repo.upsertCoachNarrative(
			USER_A,
			"2026-W50",
			"Coach rewrite",
			"2026-12-15",
		);
		expect(result).toBeNull();
		expect(repo.getById(USER_A, athlete.id)?.text).toBe("My own note");
	});

	it("drops expired notes and narrative older than 8 weeks from the prompt", () => {
		const { repo } = setup();
		repo.create(USER_A, {
			type: "constraint",
			text: "Active constraint",
			untilDate: "2026-12-15",
			author: "coach",
			writtenDate: "2026-12-01",
		});
		repo.create(USER_A, {
			type: "feedback",
			text: "Expired feedback",
			untilDate: "2026-12-14",
			author: "coach",
			writtenDate: "2026-12-01",
		});
		repo.upsertCoachNarrative(USER_A, "2026-W41", "Old week", "2026-10-05");
		repo.upsertCoachNarrative(USER_A, "2026-W45", "Recent week", "2026-11-02");

		const prompt = repo.listForPrompt(USER_A, "2026-12-15");
		expect(prompt.map((n) => n.text)).toContain("Active constraint");
		expect(prompt.map((n) => n.text)).not.toContain("Expired feedback");
		expect(prompt.map((n) => n.text)).toContain("Recent week");
		expect(prompt.map((n) => n.text)).not.toContain("Old week");

		// Expired notes stay in the store.
		const all = repo.list(USER_A);
		expect(all.map((n) => n.text)).toContain("Expired feedback");
		expect(all.map((n) => n.text)).toContain("Old week");
	});

	it("limits the prompt to the 8 most recent narrative weeks", () => {
		const { repo } = setup();
		for (let i = 0; i < 10; i++) {
			const week = `2026-W${String(41 + i).padStart(2, "0")}`;
			const date = new Date(Date.UTC(2026, 9, 12 + i * 7))
				.toISOString()
				.slice(0, 10);
			repo.upsertCoachNarrative(USER_A, week, `Narrative ${i}`, date);
		}
		const prompt = repo.listForPrompt(USER_A, "2026-12-15");
		const narratives = prompt.filter((n) => n.type === "narrative");
		expect(narratives).toHaveLength(8);
		expect(narratives[0].text).toBe("Narrative 9");
	});
});

describe("formatTrainingStateGuidance", () => {
	it("groups constraints, feedback and narrative and marks athlete notes", () => {
		const { repo } = setup();
		repo.create(USER_A, {
			type: "constraint",
			text: "No riding before 7am",
			untilDate: "2026-12-31",
			author: "athlete",
			writtenDate: "2026-12-01",
		});
		repo.create(USER_A, {
			type: "feedback",
			text: "Prefer longer warmups",
			author: "coach",
			writtenDate: "2026-12-02",
		});
		repo.upsertCoachNarrative(USER_A, "2026-W50", "Solid week", "2026-12-07");

		const text = formatTrainingStateGuidance(
			repo.listForPrompt(USER_A, "2026-12-15"),
		);
		expect(text).toContain("## Training state");
		expect(text).toContain("### Constraints");
		expect(text).toContain("No riding before 7am");
		expect(text).toContain("athlete-written");
		expect(text).toContain("Prefer longer warmups");
		expect(text).toContain("2026-W50: Solid week");
	});

	it("carries the filing rule and keeps profile confirmation", () => {
		const text = formatTrainingStateGuidance([]);
		expect(text).toContain("record_training_note");
		expect(text).toContain("without asking");
		expect(text).toContain("update_profile");
		expect(text).toContain("asking for confirmation");
	});
});
