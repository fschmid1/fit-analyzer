import type { Database } from "bun:sqlite";
import { describe, expect, it } from "bun:test";
import {
	createActivityAnalysisRepo,
	resolveAnalysisStatus,
	STOPPED_MESSAGE,
} from "./activityAnalysisRepo.js";
import { createTestDb } from "./testDb.js";

const USER = "user-1";
const OTHER = "user-2";

function makeTestDb(): Database {
	const db = createTestDb();
	db.exec(`
		CREATE TABLE activities (
			id TEXT PRIMARY KEY,
			date TEXT NOT NULL,
			summary TEXT NOT NULL,
			records TEXT NOT NULL,
			laps TEXT NOT NULL,
			user_id TEXT NOT NULL,
			created_at TEXT NOT NULL DEFAULT (datetime('now')),
			analysis TEXT,
			analysis_tool_calls TEXT,
			analysis_status TEXT,
			analysis_error TEXT
		);
	`);
	return db;
}

function insertRide(
	db: Database,
	id: string,
	date: string,
	userId = USER,
): void {
	db.prepare(
		"INSERT INTO activities (id, date, summary, records, laps, user_id) VALUES (?, ?, '{}', '[]', '[]', ?)",
	).run(id, date, userId);
}

function state(
	repo: ReturnType<typeof createActivityAnalysisRepo>,
	id: string,
	userId = USER,
) {
	return repo.getState(id, userId);
}

describe("resolveAnalysisStatus", () => {
	it("infers the status of rows that predate the queue", () => {
		expect(resolveAnalysisStatus({ analysis: null })).toEqual({
			status: "idle",
			error: null,
		});
		expect(resolveAnalysisStatus({ analysis: "## Overview" })).toEqual({
			status: "done",
			error: null,
		});
	});

	it("reads an explicit status and its error", () => {
		expect(
			resolveAnalysisStatus({
				analysis: null,
				analysis_status: "error",
				analysis_error: "OPENROUTER_KEY is not configured",
			}),
		).toEqual({ status: "error", error: "OPENROUTER_KEY is not configured" });
	});
});

describe("activityAnalysisRepo", () => {
	it("walks an activity through queued, running and done", () => {
		const db = makeTestDb();
		const repo = createActivityAnalysisRepo(db);
		insertRide(db, "ride-1", "2025-01-01");

		expect(state(repo, "ride-1")?.status).toBe("idle");

		repo.markQueued("ride-1", USER);
		expect(state(repo, "ride-1")).toEqual({ status: "queued", error: null });

		repo.markRunning("ride-1", USER);
		expect(state(repo, "ride-1")?.status).toBe("running");

		repo.markDone("ride-1", USER, "## Overview", []);
		expect(state(repo, "ride-1")).toEqual({ status: "done", error: null });
		const row = db
			.prepare(
				"SELECT analysis, analysis_tool_calls FROM activities WHERE id = 'ride-1'",
			)
			.get() as { analysis: string; analysis_tool_calls: string | null };
		expect(row.analysis).toBe("## Overview");
		expect(row.analysis_tool_calls).toBeNull();
	});

	it("keeps a previous report when a new attempt fails", () => {
		const db = makeTestDb();
		const repo = createActivityAnalysisRepo(db);
		insertRide(db, "ride-1", "2025-01-01");
		repo.markDone("ride-1", USER, "old report", []);
		repo.markQueued("ride-1", USER);
		repo.markError("ride-1", USER, "provider down");

		expect(state(repo, "ride-1")).toEqual({
			status: "error",
			error: "provider down",
		});
		expect(
			(
				db
					.prepare("SELECT analysis FROM activities WHERE id = 'ride-1'")
					.get() as {
					analysis: string;
				}
			).analysis,
		).toBe("old report");
	});

	it("puts a stopped ride back to its report, or marks it as stopped", () => {
		const db = makeTestDb();
		const repo = createActivityAnalysisRepo(db);
		insertRide(db, "new", "2025-01-01");
		insertRide(db, "analysed", "2025-01-02");
		repo.markDone("analysed", USER, "old report", []);
		for (const id of ["new", "analysed"]) {
			repo.markRunning(id, USER);
			repo.markStopped(id, USER);
		}

		expect(state(repo, "new")).toEqual({
			status: "error",
			error: STOPPED_MESSAGE,
		});
		expect(state(repo, "analysed")).toEqual({ status: "done", error: null });
	});

	it("never touches another athlete's activity", () => {
		const db = makeTestDb();
		const repo = createActivityAnalysisRepo(db);
		insertRide(db, "ride-1", "2025-01-01", USER);

		expect(repo.getState("ride-1", OTHER)).toBeNull();
		repo.markQueued("ride-1", OTHER);
		expect(repo.listQueued()).toEqual([]);
	});

	it("lists the waiting rides most recent first", () => {
		const db = makeTestDb();
		const repo = createActivityAnalysisRepo(db);
		insertRide(db, "old", "2025-01-01");
		insertRide(db, "new", "2025-03-01");
		insertRide(db, "untouched", "2025-02-01");

		repo.markQueued("old", USER);
		repo.markQueued("new", USER);

		expect(repo.listQueued().map((r) => r.id)).toEqual(["new", "old"]);
	});

	it("puts rides left running by a restart back in line", () => {
		const db = makeTestDb();
		const repo = createActivityAnalysisRepo(db);
		insertRide(db, "ride-1", "2025-01-01");
		insertRide(db, "ride-2", "2025-01-02");
		repo.markRunning("ride-1", USER);
		repo.markRunning("ride-2", USER);
		repo.markDone("ride-2", USER, "done before restart", []);

		expect(repo.requeueInterrupted()).toBe(1);
		expect(repo.listQueued().map((r) => r.id)).toEqual(["ride-1"]);
	});
});
