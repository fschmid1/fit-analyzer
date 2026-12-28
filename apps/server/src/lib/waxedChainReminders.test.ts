import "./testAppDb.js";
import { Database } from "bun:sqlite";
import { afterAll, beforeEach, describe, expect, it, mock } from "bun:test";
import type { StoredRecord } from "@fit-analyzer/shared";
import { env } from "../env.js";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

// A database from before the wax start was stored, migrated by db.ts below.
const legacy = new Database(process.env.DB_PATH);
legacy.exec(`
	CREATE TABLE user_settings (
		user_id TEXT PRIMARY KEY,
		waxed_chain_reminders_enabled INTEGER NOT NULL DEFAULT 0,
		waxed_chain_reminder_km INTEGER NOT NULL DEFAULT 300,
		waxed_chain_ntfy_topic TEXT NOT NULL DEFAULT '',
		waxed_chain_accumulated_km REAL NOT NULL DEFAULT 0,
		waxed_chain_last_notified_at TEXT
	);
	INSERT INTO user_settings VALUES ('existing', 1, 300, 'topic', 120, NULL);
`);
legacy.close();

const { db } = await import("../db.js");
const { importActivity } = await import("./activityImporter.js");
const {
	getWaxedChainReminderSettings,
	resetWaxedChainReminderProgress,
	updateWaxedChainReminderSettings,
} = await import("./waxedChainReminders.js");

const mutableEnv = env as { NTFY_HOST?: string };
const originalHost = mutableEnv.NTFY_HOST;
const originalFetch = globalThis.fetch;
const send = mock(async () => new Response("ok"));
mutableEnv.NTFY_HOST = "https://ntfy.test";
globalThis.fetch = send as unknown as typeof fetch;

afterAll(() => {
	mutableEnv.NTFY_HOST = originalHost;
	globalThis.fetch = originalFetch;
});

const USER = "rider";

/** Import a 30 km, one-hour ride that finished at the given instant. */
async function importRide(
	finishedAt: number,
	userId = USER,
	timestamp = (ms: number) => new Date(ms).toISOString(),
) {
	const records = [0, 3600].map(
		(elapsedSeconds): StoredRecord => ({
			timestamp: timestamp(finishedAt - HOUR + elapsedSeconds * 1000),
			elapsedSeconds,
			power: null,
			heartRate: null,
			cadence: null,
			speed: 30,
			gradient: null,
			lat: null,
			lng: null,
		}),
	);
	const result = await importActivity(
		db,
		{
			source: "strava",
			sourceActivityId: crypto.randomUUID(),
			userId,
			records,
			summary: { date: "2026-01-01", totalTimerTime: 3600 } as never,
			laps: [],
		},
		{
			sideEffects: {
				maybeUpdateAthleteLocation: () => {},
				queueAnalysis: () => {},
				queueDescription: () => {},
			},
		},
	);
	expect(result.status).toBe("imported");
}

const km = (userId = USER) =>
	getWaxedChainReminderSettings(userId).accumulatedKm;

const save = (enabled: boolean, thresholdKm = 300) =>
	updateWaxedChainReminderSettings(USER, {
		enabled,
		thresholdKm,
		ntfyTopic: "topic",
	});

/** Move the stored wax start into the past. */
const waxedAgo = (ms: number) =>
	db.run(
		"UPDATE user_settings SET waxed_chain_started_at = ? WHERE user_id = ?",
		[new Date(Date.now() - ms).toISOString(), USER],
	);

/** Do something while a reminder is being sent, then answer. */
const whileSending = (action: () => unknown, status = 200) =>
	send.mockImplementationOnce(async () => {
		await action();
		return new Response("", { status });
	});

beforeEach(() => {
	db.run("DELETE FROM user_settings WHERE user_id = ?", [USER]);
	send.mockClear();
});

describe("waxed chain distance", () => {
	it("ignores imported history and sends nothing for it", async () => {
		save(true, 50);
		for (const days of [3, 30, 300]) await importRide(Date.now() - days * DAY);
		expect(km()).toBe(0);
		expect(send).not.toHaveBeenCalled();
	});

	it("counts rides on the current wax, however late they sync", async () => {
		save(true, 50);
		waxedAgo(3 * DAY);
		await importRide(Date.now() - DAY);
		expect(km()).toBe(30);
		await importRide(Date.now());
		expect(km()).toBe(10);
		expect(send).toHaveBeenCalledTimes(1);
	});

	it("counts a ride that finished shortly after the wax started", async () => {
		save(true);
		waxedAgo(DAY);
		await importRide(Date.now() - DAY + 60_000);
		await importRide(Date.now() - DAY - 60_000);
		expect(km()).toBe(30);
	});

	it("does not count a ride without a usable timestamp", async () => {
		save(true);
		await importRide(Date.now(), USER, () => "");
		expect(km()).toBe(0);
	});

	it("starts over on reset", async () => {
		save(true);
		waxedAgo(5 * DAY);
		await importRide(Date.now() - 2 * DAY);
		expect(km()).toBe(30);
		resetWaxedChainReminderProgress(USER);
		await importRide(Date.now() - DAY);
		expect(km()).toBe(0);
		await importRide(Date.now() + 1000);
		expect(km()).toBe(30);
	});

	it("keeps the wax start when the threshold changes", async () => {
		save(true);
		waxedAgo(5 * DAY);
		save(true, 200);
		await importRide(Date.now() - DAY);
		expect(km()).toBe(30);
	});

	it("keeps the distance but skips the off period when switched back on", async () => {
		save(true);
		waxedAgo(5 * DAY);
		await importRide(Date.now() - 4 * DAY);
		save(false);
		save(true);
		await importRide(Date.now() - DAY);
		expect(km()).toBe(30);
		await importRide(Date.now() + 1000);
		expect(km()).toBe(60);
	});

	it("keeps a reset made while the reminder is being sent", async () => {
		for (const status of [200, 500]) {
			save(true, 20);
			waxedAgo(DAY);
			whileSending(() => resetWaxedChainReminderProgress(USER), status);
			await importRide(Date.now());
			expect(km()).toBe(0);
			expect(getWaxedChainReminderSettings(USER).lastNotifiedAt).toBeNull();
		}
	});

	it("keeps a ride imported while the reminder is being sent", async () => {
		save(true, 50);
		waxedAgo(DAY);
		await importRide(Date.now());
		whileSending(() => {
			db.run(
				"UPDATE user_settings SET waxed_chain_accumulated_km = waxed_chain_accumulated_km + 15 WHERE user_id = ?",
				[USER],
			);
		});
		await importRide(Date.now());
		expect(km()).toBe(25);
	});

	it("tries again with the next ride when sending fails", async () => {
		save(true, 50);
		waxedAgo(DAY);
		await importRide(Date.now());
		whileSending(() => {}, 500);
		await importRide(Date.now());
		expect(km()).toBe(60);
		await importRide(Date.now());
		expect(km()).toBe(40);
	});

	it("keeps an existing athlete's distance and counts only new rides", async () => {
		expect(km("existing")).toBe(120);
		await importRide(Date.now() - 30 * DAY, "existing");
		expect(km("existing")).toBe(120);
		// Ridden just before the upgrade, synced after it.
		await importRide(Date.now() - 12 * HOUR, "existing");
		await importRide(Date.now(), "existing");
		expect(km("existing")).toBe(180);
	});
});
