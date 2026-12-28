import { Database } from "bun:sqlite";
import { describe, expect, it } from "bun:test";
import {
	migrateLegacyHaeHistory,
	migrateLegacyNtfyTopic,
} from "./legacyDataMigrations.js";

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
