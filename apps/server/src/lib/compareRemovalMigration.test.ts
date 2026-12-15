import { describe, expect, it } from "bun:test";
import { createTestDb } from "./testDb.js";
import { createThreadRepo } from "./threadRepo.js";
import { createMessageRepo } from "./messageRepo.js";
import { createTrainingNotesRepo } from "./trainingNotesRepo.js";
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

function suppressConsoleError(): () => void {
	const original = console.error;
	console.error = () => {};
	return () => {
		console.error = original;
	};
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
			// Extraction must run before any destructive step.
			expect(columns(db)).toContain("compare_thread_ids");
			expect(columns(db)).toContain("compare_enabled");
			expect(threads.getById("user-a", compareThread.id)?.id).toBe(
				compareThread.id,
			);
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
		const aCompare = threads.create("user-a", "act-1", "A compare", null);
		expect(aGeneral.id).toBeTypeOf("string");
		expect(cGeneral.id).toBeTypeOf("string");
		db.prepare(
			"INSERT INTO user_settings (user_id, compare_thread_ids, compare_enabled) VALUES (?, ?, ?)",
		).run("user-a", JSON.stringify([aCompare.id]), 1);
		db.prepare(
			"INSERT INTO user_settings (user_id, compare_thread_ids, compare_enabled) VALUES (?, ?, ?)",
		).run("user-c", "[]", 1);

		// Two identical coach notes a skipped athlete already has must not be
		// touched: dedupe only covers users whose extraction completed.
		const notes = createTrainingNotesRepo(db);
		for (let i = 0; i < 2; i++) {
			notes.create("user-a", {
				type: "constraint",
				text: "Only 6 hours a week",
				author: "coach",
				writtenDate: "2026-12-15",
			});
		}

		const extracted: string[] = [];
		const restoreError = suppressConsoleError();
		try {
			await runCompareRemovalMigration(db, async (userId) => {
				if (userId === "user-a") throw new Error("model down");
				extracted.push(userId);
			});
		} finally {
			restoreError();
		}

		expect(extracted).toEqual(["user-c"]);
		expect(notes.list("user-a")).toHaveLength(2);
		// Failed extraction leaves the general thread readable.
		expect(threads.getById("user-a", aGeneral.id)?.id).toBe(aGeneral.id);
		expect(columns(db)).not.toContain("compare_thread_ids");
		expect(columns(db)).not.toContain("compare_enabled");
		expect(threads.getById("user-a", aCompare.id)).toBeNull();
	});

	it("leaves columns in place if extraction is interrupted, and retry dedupes notes and drops columns", async () => {
		const db = createTestDb();
		const { threads } = seed(db);
		const generalThread = threads.create("user-a", "general", "A chat", null);
		const compareThread = threads.create("user-a", "act-1", "A compare", null);
		db.prepare(
			"INSERT INTO user_settings (user_id, compare_thread_ids, compare_enabled) VALUES (?, ?, ?)",
		).run("user-a", JSON.stringify([compareThread.id]), 1);

		const notes = createTrainingNotesRepo(db);
		const extractor = async (userId: string) => {
			notes.create(userId, {
				type: "constraint",
				text: "Only 6 hours a week",
				author: "coach",
				writtenDate: "2026-12-15",
			});
		};

		// Simulate a crash after extraction wrote a note but before the
		// destructive transaction ran (during the dedupe pass).
		const originalPrepare = db.prepare.bind(db);
		let interrupted = false;
		db.prepare = ((sql: string) => {
			if (!interrupted && sql.includes("FROM training_notes")) {
				interrupted = true;
				throw new Error("simulated crash");
			}
			return originalPrepare(sql);
		}) as typeof db.prepare;
		try {
			await expect(runCompareRemovalMigration(db, extractor)).rejects.toThrow(
				"simulated crash",
			);
		} finally {
			db.prepare = originalPrepare;
		}

		expect(interrupted).toBe(true);
		expect(columns(db)).toContain("compare_thread_ids");
		expect(columns(db)).toContain("compare_enabled");
		expect(threads.getById("user-a", compareThread.id)?.id).toBe(
			compareThread.id,
		);
		expect(notes.list("user-a")).toHaveLength(1);

		// Retry: extraction creates the same note again, dedupe collapses it,
		// then the destructive transaction drops the columns.
		await runCompareRemovalMigration(db, extractor);
		expect(notes.list("user-a")).toHaveLength(1);
		expect(notes.list("user-a")[0]?.text).toBe("Only 6 hours a week");
		expect(columns(db)).not.toContain("compare_thread_ids");
		expect(columns(db)).not.toContain("compare_enabled");
		expect(threads.getById("user-a", compareThread.id)).toBeNull();
		expect(threads.getById("user-a", generalThread.id)?.id).toBe(
			generalThread.id,
		);
	});

	it("dedupes coach constraint/feedback notes by user, type, trimmed text, and week key", async () => {
		const db = createTestDb();
		const { threads } = seed(db);
		threads.create("user-a", "general", "A chat", null);
		db.prepare(
			"INSERT INTO user_settings (user_id, compare_thread_ids, compare_enabled) VALUES (?, ?, ?)",
		).run("user-a", "[]", 1);

		const notes = createTrainingNotesRepo(db);
		await runCompareRemovalMigration(db, async (userId) => {
			notes.create(userId, {
				type: "constraint",
				text: "Hydrate",
				author: "coach",
				writtenDate: "2026-12-15",
				weekKey: "2026-W50",
			});
			notes.create(userId, {
				type: "constraint",
				text: "  Hydrate  ",
				author: "coach",
				writtenDate: "2026-12-15",
				weekKey: "2026-W50",
			});
			// Different type: kept.
			notes.create(userId, {
				type: "feedback",
				text: "Hydrate",
				author: "coach",
				writtenDate: "2026-12-15",
				weekKey: "2026-W50",
			});
			// Different week key: kept.
			notes.create(userId, {
				type: "constraint",
				text: "Hydrate",
				author: "coach",
				writtenDate: "2026-12-15",
				weekKey: "2026-W51",
			});
			// Athlete-authored note: never deduped away.
			notes.create(userId, {
				type: "constraint",
				text: "Hydrate",
				author: "athlete",
				writtenDate: "2026-12-15",
				weekKey: "2026-W50",
			});
		});

		const saved = notes.list("user-a");
		expect(saved).toHaveLength(4);
		expect(saved.filter((note) => note.author === "coach")).toHaveLength(3);
		expect(saved.filter((note) => note.author === "athlete")).toHaveLength(1);
		expect(
			saved.filter(
				(note) =>
					note.type === "constraint" &&
					note.author === "coach" &&
					note.weekKey === "2026-W50",
			),
		).toHaveLength(1);
	});

	it("rolls back thread deletion and columns when dropping a column fails, and retries safely", async () => {
		const db = createTestDb();
		const { threads } = seed(db);
		threads.create("user-a", "general", "A chat", null);
		const compareThread = threads.create("user-a", "act-1", "A compare", null);
		db.prepare(
			"INSERT INTO user_settings (user_id, compare_thread_ids, compare_enabled) VALUES (?, ?, ?)",
		).run("user-a", JSON.stringify([compareThread.id]), 1);
		// SQLite refuses to drop a column referenced by an index.
		db.exec(
			"CREATE INDEX idx_block_compare_enabled ON user_settings(compare_enabled)",
		);

		const notes = createTrainingNotesRepo(db);
		const extractor = async (userId: string) => {
			notes.create(userId, {
				type: "constraint",
				text: "Only 6 hours a week",
				author: "coach",
				writtenDate: "2026-12-15",
			});
		};

		const restoreError = suppressConsoleError();
		try {
			await runCompareRemovalMigration(db, extractor);
		} finally {
			restoreError();
		}

		// Transaction rolled back: both columns and the compare thread remain.
		expect(columns(db)).toContain("compare_thread_ids");
		expect(columns(db)).toContain("compare_enabled");
		expect(threads.getById("user-a", compareThread.id)?.id).toBe(
			compareThread.id,
		);
		expect(notes.list("user-a")).toHaveLength(1);

		db.exec("DROP INDEX idx_block_compare_enabled");
		await runCompareRemovalMigration(db, extractor);

		expect(notes.list("user-a")).toHaveLength(1);
		expect(columns(db)).not.toContain("compare_thread_ids");
		expect(columns(db)).not.toContain("compare_enabled");
		expect(threads.getById("user-a", compareThread.id)).toBeNull();
	});
});
