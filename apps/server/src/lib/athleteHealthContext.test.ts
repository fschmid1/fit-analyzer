import { describe, expect, it } from "bun:test";
import { createTestDb } from "./testDb.js";
import { hasHealthForLocalDate } from "./athleteHealthContext.js";
import {
	newestRelevantHealthDateForSource,
	qualifiesHealthSnapshot,
} from "./healthSource.js";

describe("qualifiesHealthSnapshot", () => {
	it("qualifies a sleep night, resting HR or HRV", () => {
		expect(
			qualifiesHealthSnapshot("openwearables", {
				sleep: { durationMinutes: 420 },
			}),
		).toBe(true);
		expect(
			qualifiesHealthSnapshot("openwearables", {
				dailyRestingHeartRateBpm: 48,
			}),
		).toBe(true);
		expect(
			qualifiesHealthSnapshot("openwearables", { dailyHrvSdnnMs: 70 }),
		).toBe(true);
		expect(qualifiesHealthSnapshot("health_auto_export", { rhr: 50 })).toBe(
			true,
		);
		expect(qualifiesHealthSnapshot("health_auto_export", { hrv: 60 })).toBe(
			true,
		);
	});

	it("rejects daytime HR, body composition, temperature and current-only OW body summaries", () => {
		expect(
			qualifiesHealthSnapshot("health_auto_export", {
				heartRateReadings: [{ date: "2026-12-16 12:00:00", avg: 70 }],
			}),
		).toBe(false);
		expect(
			qualifiesHealthSnapshot("openwearables", {
				weightKg: 70,
				bodyTemperatureC: 36.6,
			}),
		).toBe(false);
		expect(
			qualifiesHealthSnapshot("openwearables", {
				restingHeartRateBpm: 48,
				avgHrvSdnnMs: 70,
			}),
		).toBe(false);
		expect(
			qualifiesHealthSnapshot("health_auto_export", {
				temperature: 36.5,
				bodyComposition: { weightKg: 70 },
			}),
		).toBe(false);
	});
});

describe("hasHealthForLocalDate", () => {
	function setup() {
		const db = createTestDb();
		db.exec(`
			CREATE TABLE health_daily_history (
				user_id TEXT NOT NULL,
				source TEXT NOT NULL,
				date TEXT NOT NULL,
				data TEXT NOT NULL,
				updated_at TEXT NOT NULL DEFAULT (datetime('now')),
				PRIMARY KEY (user_id, source, date)
			);
		`);
		return db;
	}

	it("is true only for today's qualifying snapshot", () => {
		const db = setup();
		db.prepare("INSERT INTO user_settings (user_id) VALUES (?)").run("u1");
		db.prepare(
			"INSERT INTO health_daily_history (user_id, source, date, data) VALUES (?, ?, ?, ?)",
		).run(
			"u1",
			"openwearables",
			"2026-12-16",
			JSON.stringify({ dailyRestingHeartRateBpm: 49 }),
		);
		expect(hasHealthForLocalDate("u1", "2026-12-16", "UTC", db)).toBe(true);
		// Yesterday's snapshot does not satisfy today.
		expect(hasHealthForLocalDate("u1", "2026-12-17", "UTC", db)).toBe(false);
	});

	it("rejects a daytime heart-rate-only snapshot", () => {
		const db = setup();
		db.prepare("INSERT INTO user_settings (user_id) VALUES (?)").run("u2");
		db.prepare(
			"INSERT INTO health_daily_history (user_id, source, date, data) VALUES (?, ?, ?, ?)",
		).run(
			"u2",
			"health_auto_export",
			"2026-12-16",
			JSON.stringify({
				heartRateReadings: [{ date: "2026-12-16 12:00:00", avg: 72 }],
				bodyComposition: { weightKg: 70 },
			}),
		);
		expect(hasHealthForLocalDate("u2", "2026-12-16", "UTC", db)).toBe(false);
	});

	it("reports the newest qualifying date for a specific source", () => {
		const db = setup();
		db.prepare("INSERT INTO user_settings (user_id) VALUES (?)").run("u3");
		db.prepare(
			"INSERT INTO health_daily_history (user_id, source, date, data) VALUES (?, ?, ?, ?)",
		).run(
			"u3",
			"health_auto_export",
			"2026-12-15",
			JSON.stringify({ hrv: 60 }),
		);
		db.prepare(
			"INSERT INTO health_daily_history (user_id, source, date, data) VALUES (?, ?, ?, ?)",
		).run(
			"u3",
			"openwearables",
			"2026-12-16",
			JSON.stringify({ dailyRestingHeartRateBpm: 48 }),
		);
		expect(
			newestRelevantHealthDateForSource(
				"u3",
				"health_auto_export",
				db,
				"2026-12-16",
			),
		).toBe("2026-12-15");
		expect(
			newestRelevantHealthDateForSource(
				"u3",
				"openwearables",
				db,
				"2026-12-16",
			),
		).toBe("2026-12-16");
		db.prepare(
			"INSERT INTO health_daily_history (user_id, source, date, data) VALUES (?, ?, ?, ?)",
		).run(
			"u3",
			"openwearables",
			"2026-12-17",
			JSON.stringify({ dailyRestingHeartRateBpm: 47 }),
		);
		expect(
			newestRelevantHealthDateForSource(
				"u3",
				"openwearables",
				db,
				"2026-12-18",
			),
		).toBe("2026-12-17");
		expect(
			newestRelevantHealthDateForSource(
				"u3",
				"openwearables",
				db,
				"2026-12-16",
			),
		).toBe("2026-12-16");

		db.prepare(
			"INSERT INTO user_settings (user_id, health_source) VALUES ('u4', 'health_auto_export')",
		).run();
		db.prepare(
			"INSERT INTO health_daily_history (user_id, source, date, data) VALUES (?, ?, ?, ?)",
		).run(
			"u4",
			"health_auto_export",
			"2026-12-01",
			JSON.stringify({ hrv: 55 }),
		);
		db.prepare(
			"INSERT INTO health_daily_history (user_id, source, date, data) VALUES (?, ?, ?, ?)",
		).run(
			"u4",
			"openwearables",
			"2026-12-16",
			JSON.stringify({ dailyRestingHeartRateBpm: 48 }),
		);
		// Old HAE history outside the 8-day context window falls back to OW.
		expect(hasHealthForLocalDate("u4", "2026-12-16", "UTC", db)).toBe(true);
	});
});
