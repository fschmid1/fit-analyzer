import { describe, expect, it, spyOn } from "bun:test";
import { createHealthHistoryRepo } from "./healthHistory.js";
import { migrateLegacyHealthDays } from "./legacyHealthMigration.js";
import { createTestDb } from "./testDb.js";

const HAE = "health_auto_export";
const OW = "openwearables";

/** Rows as the removed code wrote them. */
function legacyDb(rows: [source: string, date: string, data: unknown][]) {
	const db = createTestDb();
	for (const [source, date, data] of rows) {
		db.prepare(
			"INSERT INTO health_daily_history (user_id, source, date, data, updated_at) VALUES ('u', ?, ?, ?, 't1')",
		).run(source, date, typeof data === "string" ? data : JSON.stringify(data));
	}
	return db;
}

const days = (db: ReturnType<typeof createTestDb>) =>
	createHealthHistoryRepo(db).range("u", "0000-01-01", "9999-12-31");

const stages = {
	awakeMinutes: 5,
	lightMinutes: 240,
	deepMinutes: 80,
	remMinutes: 95,
};

describe("migrateLegacyHealthDays", () => {
	it("works out the heart rates of a Health Auto Export night", () => {
		const reading = (time: string, avg: number) => ({
			date: `2026-08-02 ${time} +0200`,
			avg,
			min: avg,
			max: avg,
		});
		const db = legacyDb([
			[
				HAE,
				"2026-08-02",
				{
					rhr: 55,
					hrv: 61.5,
					respiratoryRate: 14.1,
					spo2: 97,
					temperature: null,
					sleep: {
						durationMinutes: 420,
						efficiencyPercent: 91,
						stages,
						sleepStart: null,
						sleepEnd: "2026-08-02 06:30:00 +0200",
						sessions: [],
					},
					heartRateReadings: [
						reading("01:00:00", 48),
						reading("05:00:00", 51),
						reading("06:40:00", 58),
						reading("06:50:00", 54),
						reading("07:10:00", 45),
						reading("14:00:00", 90),
					],
					bloodPressure: null,
					bodyComposition: { weightKg: 71.2, heightCm: 180 },
				},
			],
		]);
		migrateLegacyHealthDays(db);
		expect(days(db)).toEqual([
			{
				date: "2026-08-02",
				restingHeartRate: 55,
				sleepHeartRate: 49.5,
				morningHeartRate: 54,
				hrvMs: 61.5,
				respiratoryRate: 14.1,
				spo2: 97,
				temperatureC: null,
				weightKg: 71.2,
				sleep: {
					durationMinutes: 420,
					efficiencyPercent: 91,
					stages,
					start: "2026-08-01T21:30:00.000Z",
					end: "2026-08-02T04:30:00.000Z",
				},
			},
		]);
	});

	it("takes OpenWearables where Health Auto Export has nothing", () => {
		const db = legacyDb([
			[HAE, "2026-08-01", { hrv: 60 }],
			[OW, "2026-08-01", { dailyHrvSdnnMs: 40 }],
			// Daytime heart rate alone gives no value.
			[HAE, "2026-08-02", { heartRateReadings: [{ date: "x", avg: 80 }] }],
			[
				OW,
				"2026-08-02",
				{
					sleep: {
						durationMinutes: 400,
						efficiencyPercent: 88.4,
						stages: null,
						avgHeartRateBpm: 52,
						avgHrvSdnnMs: 45,
						avgRespiratoryRate: 13.5,
						avgSpo2Percent: 96,
					},
					dailyRestingHeartRateBpm: 49,
				},
			],
			// Only averages over seven days, which are no values of this day.
			[OW, "2026-08-03", { restingHeartRateBpm: 50, avgHrvSdnnMs: 44 }],
		]);
		migrateLegacyHealthDays(db);
		expect(days(db)).toMatchObject([
			{ date: "2026-08-01", hrvMs: 60 },
			{
				date: "2026-08-02",
				restingHeartRate: 49,
				sleepHeartRate: null,
				hrvMs: 45,
				respiratoryRate: 13.5,
				spo2: 96,
				sleep: { durationMinutes: 400, efficiencyPercent: 88, start: null },
			},
		]);
	});

	it("leaves the old rows alone, skips broken ones and runs once", () => {
		const warn = spyOn(console, "warn").mockImplementation(() => {});
		const db = legacyDb([
			[HAE, "2026-08-01", "{not json"],
			[HAE, "2026-08-02", { hrv: 60 }],
		]);
		const old = () =>
			db.query("SELECT * FROM health_daily_history WHERE source = ?").all(HAE);
		const before = old();
		migrateLegacyHealthDays(db);
		warn.mockRestore();
		expect(old()).toEqual(before);
		expect(days(db).map((day) => day.date)).toEqual(["2026-08-02"]);

		db.run("DELETE FROM health_daily_history WHERE source = 'apple_health'");
		migrateLegacyHealthDays(db);
		expect(days(db)).toEqual([]);
	});

	it("does not count as an upload", () => {
		const db = legacyDb([[HAE, "2026-08-02", { hrv: 60 }]]);
		migrateLegacyHealthDays(db);
		expect(createHealthHistoryRepo(db).lastSyncAt("u")).toBeNull();
	});
});
