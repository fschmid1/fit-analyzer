import { describe, expect, it } from "bun:test";
import { createTestDb } from "../lib/testDb.js";
import { createPlanRefreshLogRepo } from "../lib/planRefreshLogRepo.js";
import { createTrainingNotesRepo } from "../lib/trainingNotesRepo.js";
import { createTrainingStateRoutes } from "./trainingState.js";

function setup() {
	const db = createTestDb();
	const notesRepo = createTrainingNotesRepo(db);
	const refreshLogRepo = createPlanRefreshLogRepo(db);
	const app = createTrainingStateRoutes({
		notesRepo,
		refreshLogRepo,
		todayForUser: () => "2026-12-16",
	});
	return { app, notesRepo };
}

describe("POST /api/training-state/notes", () => {
	it("stamps athlete-written notes with the training-timezone date", async () => {
		const { app, notesRepo } = setup();
		const response = await app.request("/notes", {
			method: "POST",
			headers: {
				"x-authentik-username": "user-a",
				"content-type": "application/json",
			},
			body: JSON.stringify({
				type: "constraint",
				text: "No riding before 7am",
			}),
		});

		expect(response.status).toBe(201);
		const body = (await response.json()) as {
			note: { writtenDate: string; author: string };
		};
		expect(body.note.writtenDate).toBe("2026-12-16");
		expect(body.note.author).toBe("athlete");

		const stored = notesRepo.list("user-a");
		expect(stored).toHaveLength(1);
		expect(stored[0].writtenDate).toBe("2026-12-16");
	});
});
