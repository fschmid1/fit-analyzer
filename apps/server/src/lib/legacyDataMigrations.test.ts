import { Database } from "bun:sqlite";
import { describe, expect, it, spyOn } from "bun:test";
import {
	migrateLegacyChatMessages,
	migrateLegacyHaeHistory,
	migrateLegacyNtfyTopic,
} from "./legacyDataMigrations.js";
import { createTestDb } from "./testDb.js";

function healthDb(): Database {
	const db = new Database(":memory:");
	db.exec(`
		CREATE TABLE hae_health_history (
			user_id TEXT, date TEXT, data TEXT, updated_at TEXT,
			PRIMARY KEY (user_id, date)
		);
		INSERT INTO hae_health_history VALUES
			('u1', '2026-08-01', '{"hrv":55}', 't1'),
			('u1', '2026-08-02', '{"hrv":1}', 't1');
	`);
	return db;
}

const NEW_TABLE = `
	CREATE TABLE health_daily_history (
		user_id TEXT, source TEXT, date TEXT, data TEXT, updated_at TEXT,
		PRIMARY KEY (user_id, source, date)
	);
	INSERT INTO health_daily_history VALUES
		('u1', 'health_auto_export', '2026-08-02', '{"hrv":60}', 't2');
`;

const count = (db: Database, table: string) =>
	db.query<{ n: number }, []>(`SELECT count(*) AS n FROM ${table}`).get()?.n;

describe("migrateLegacyChatMessages", () => {
	function chatDb(blobs: Record<string, string>): Database {
		const db = createTestDb();
		db.exec("ALTER TABLE trainer_chats ADD COLUMN messages TEXT");
		for (const [id, messages] of Object.entries(blobs)) {
			db.prepare(
				"INSERT INTO trainer_chats (id, activity_id, user_id, messages) VALUES (?, 'a', 'u', ?)",
			).run(id, messages);
		}
		return db;
	}
	const blob = (...ids: string[]) =>
		JSON.stringify(
			ids.map((id) => ({
				id,
				role: "user",
				content: id,
				createdAt: "2025-01-01T00:00:00.000Z",
			})),
		);

	it("moves the messages once, so deleted ones stay deleted", () => {
		const db = chatDb({ c1: blob("m1", "m2") });
		migrateLegacyChatMessages(db);
		expect(count(db, "trainer_messages")).toBe(2);

		db.exec("DELETE FROM trainer_messages");
		migrateLegacyChatMessages(db);
		expect(count(db, "trainer_messages")).toBe(0);
	});

	it("does not bring back deleted messages of a chat migrated earlier", () => {
		const db = chatDb({ c1: blob("m1", "m2") });
		db.exec(
			"INSERT INTO trainer_messages (id, chat_id, role, content) VALUES ('m1', 'c1', 'user', 'm1')",
		);
		migrateLegacyChatMessages(db);
		db.exec("DELETE FROM trainer_messages");
		migrateLegacyChatMessages(db);
		expect(count(db, "trainer_messages")).toBe(0);
	});

	it("keeps a blob it cannot move completely and still moves the others", () => {
		const warn = spyOn(console, "warn").mockImplementation(() => {});
		const broken = {
			json: "[{",
			shape: '{"id":"x"}',
			field: '[{"id":"ok","role":"user","content":"c","createdAt":"t"},{}]',
			conflict: blob("m1"),
		};
		const db = chatDb({ good: blob("m1"), ...broken });
		migrateLegacyChatMessages(db);
		warn.mockRestore();

		expect(db.query("SELECT id, chat_id FROM trainer_messages").all()).toEqual([
			{ id: "m1", chat_id: "good" },
		]);
		const kept = db
			.query("SELECT id, messages FROM trainer_chats WHERE messages != '[]'")
			.all() as Array<{ id: string; messages: string }>;
		expect(
			Object.fromEntries(kept.map((row) => [row.id, row.messages])),
		).toEqual(broken);
	});

	it("does nothing on a database that never had blobs", () => {
		expect(() => migrateLegacyChatMessages(createTestDb())).not.toThrow();
	});
});

describe("migrateLegacyHaeHistory", () => {
	it("copies once without overwriting newer rows, so deletes stick", () => {
		const db = healthDb();
		db.exec(NEW_TABLE);
		migrateLegacyHaeHistory(db);
		expect(
			db
				.query("SELECT date, data FROM health_daily_history ORDER BY date")
				.all(),
		).toEqual([
			{ date: "2026-08-01", data: '{"hrv":55}' },
			{ date: "2026-08-02", data: '{"hrv":60}' },
		]);

		db.exec("DELETE FROM health_daily_history");
		migrateLegacyHaeHistory(db);
		expect(count(db, "health_daily_history")).toBe(0);
	});

	it("keeps the legacy rows when the copy fails", () => {
		const db = healthDb();
		expect(() => migrateLegacyHaeHistory(db)).toThrow();
		expect(count(db, "hae_health_history")).toBe(2);
	});
});

describe("migrateLegacyNtfyTopic", () => {
	it("moves the topic once, so it can be cleared", () => {
		const db = new Database(":memory:");
		db.exec(`
			CREATE TABLE user_settings (
				user_id TEXT PRIMARY KEY, ntfy_topic TEXT, waxed_chain_ntfy_topic TEXT
			);
			INSERT INTO user_settings VALUES ('old', '', 'legacy'), ('new', 'mine', 'legacy');
		`);
		const topics = () =>
			db
				.query<{ ntfy_topic: string }, []>(
					"SELECT ntfy_topic FROM user_settings ORDER BY user_id",
				)
				.all()
				.map((row) => row.ntfy_topic);

		migrateLegacyNtfyTopic(db);
		expect(topics()).toEqual(["mine", "legacy"]);

		db.exec("UPDATE user_settings SET ntfy_topic = ''");
		migrateLegacyNtfyTopic(db);
		expect(topics()).toEqual(["", ""]);
	});
});
