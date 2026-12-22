import { describe, expect, it } from "bun:test";
import { createTestDb } from "./testDb.js";
import {
	createProactiveSettingsRepo,
	validateProactiveSettingsPatch,
} from "./proactiveSettings.js";
import {
	enqueueReadiness,
	maybeEnqueueRideDebrief,
	runAfterSettles,
} from "./proactiveTriggers.js";
import { createCoachTriggerRepo } from "./coachTriggerRepo.js";

describe("validateProactiveSettingsPatch", () => {
	it("accepts valid booleans, kinds, HH:MM times and max pushes 0-5", () => {
		expect(
			validateProactiveSettingsPatch({
				enabled: true,
				kinds: { rideDebrief: false },
				push: true,
				quietStart: "21:30",
				quietEnd: "06:45",
				maxPushesPerDay: 5,
			}),
		).toEqual({
			ok: true,
			patch: {
				enabled: true,
				kinds: { rideDebrief: false },
				push: true,
				quietStart: "21:30",
				quietEnd: "06:45",
				maxPushesPerDay: 5,
			},
		});
	});

	it("rejects invalid HH:MM, max pushes range and non-boolean kinds", () => {
		expect(validateProactiveSettingsPatch({ quietStart: "24:00" }).ok).toBe(
			false,
		);
		expect(validateProactiveSettingsPatch({ quietEnd: "7:00" }).ok).toBe(false);
		expect(validateProactiveSettingsPatch({ maxPushesPerDay: 6 }).ok).toBe(
			false,
		);
		expect(validateProactiveSettingsPatch({ maxPushesPerDay: 1.5 }).ok).toBe(
			false,
		);
		expect(validateProactiveSettingsPatch({ maxPushesPerDay: -1 }).ok).toBe(
			false,
		);
		expect(
			validateProactiveSettingsPatch({ kinds: { readiness: "yes" } }).ok,
		).toBe(false);
		expect(validateProactiveSettingsPatch({ enabled: "yes" }).ok).toBe(false);
		expect(validateProactiveSettingsPatch({ push: 1 }).ok).toBe(false);
	});
});

describe("proactive settings repo", () => {
	it("defaults proactive off and sets the missed watermark to yesterday on enable", () => {
		const db = createTestDb();
		const repo = createProactiveSettingsRepo(db);
		expect(repo.get("u1")).toMatchObject({
			enabled: false,
			push: true,
			quietStart: "22:00",
			quietEnd: "07:00",
			maxPushesPerDay: 2,
		});
		repo.update("u1", { enabled: true }, new Date("2026-12-16T13:00:00.000Z"));
		expect(repo.getMissedCheckDate("u1")).toBe("2026-12-15");

		// Later updates do not move the watermark.
		repo.update("u1", { push: false }, new Date("2026-12-17T13:00:00.000Z"));
		expect(repo.getMissedCheckDate("u1")).toBe("2026-12-15");
	});

	it("uses the legacy Google timezone when setting the watermark on enable", () => {
		const db = createTestDb();
		const repo = createProactiveSettingsRepo(db);
		db.prepare(
			"INSERT INTO google_tokens (user_id, tz, calendar_id) VALUES ('legacy', 'Europe/Zurich', 'cal-1')",
		).run();
		repo.update(
			"legacy",
			{ enabled: true },
			new Date("2026-12-16T23:30:00.000Z"),
		);
		// 23:30 UTC is already 2026-12-17 in Zurich, so yesterday is the 16th.
		expect(repo.getMissedCheckDate("legacy")).toBe("2026-12-16");
	});

	it("lists enabled candidates with plan target and UTC fallback timezone", () => {
		const db = createTestDb();
		const repo = createProactiveSettingsRepo(db);
		repo.update("u1", { enabled: true }, new Date("2026-12-16T10:00:00.000Z"));
		db.prepare(
			"UPDATE user_settings SET training_timezone = 'Europe/Zurich' WHERE user_id = ?",
		).run("u1");
		db.prepare(
			"INSERT INTO google_tokens (user_id, calendar_id, tz) VALUES ('u1', 'cal-1', 'Europe/Zurich')",
		).run();
		const snapshot = repo.listCandidateSnapshot();
		expect(snapshot.all).toHaveLength(1);
		expect(snapshot.all[0]).toMatchObject({
			userId: "u1",
			timezone: "Europe/Zurich",
			hasPlanTarget: true,
		});
		expect(snapshot.missed.map((candidate) => candidate.userId)).toEqual([
			"u1",
		]);

		repo.update("u2", { enabled: true }, new Date("2026-12-16T10:00:00.000Z"));
		const u2 = repo.listCandidateSnapshot().all.find((c) => c.userId === "u2");
		expect(u2?.timezone).toBeNull();
		expect(u2?.scheduleTimezone).toBe("UTC");
		expect(u2?.hasPlanTarget).toBe(false);
	});
});

describe("runAfterSettles", () => {
	it("runs the hook after a failed filing promise without throwing", async () => {
		let hooked = false;
		const failing = Promise.reject(new Error("filing failed"));
		runAfterSettles(failing, () => {
			hooked = true;
		});
		await new Promise((resolve) => setTimeout(resolve, 10));
		expect(hooked).toBe(true);
	});

	it("still runs the hook when a stalled filing times out at the deadline", async () => {
		const { createRunDeadline } = await import("./coachRunDeadline.js");
		let hooked = false;
		const deadline = createRunDeadline(10);
		const stalled = new Promise<void>((_resolve, reject) => {
			deadline.signal.addEventListener("abort", () => {
				reject(new Error("Coach run timed out"));
			});
		});
		runAfterSettles(stalled, () => {
			hooked = true;
		});
		await new Promise((resolve) => setTimeout(resolve, 40));
		deadline.clear();
		expect(hooked).toBe(true);
	});

	it("runs the hook after a stalled promise resolves, and swallows hook errors", async () => {
		let hooked = false;
		let resolveFiling: () => void = () => {};
		const stalled = new Promise<void>((resolve) => {
			resolveFiling = resolve;
		});
		runAfterSettles(stalled, () => {
			hooked = true;
			throw new Error("hook failed");
		});
		expect(hooked).toBe(false);
		resolveFiling();
		await new Promise((resolve) => setTimeout(resolve, 10));
		expect(hooked).toBe(true);
	});
});

describe("maybeEnqueueRideDebrief", () => {
	function setup(now = new Date("2026-12-16T10:00:00.000Z")) {
		const db = createTestDb();
		db.exec(`
			CREATE TABLE activities (
				id TEXT PRIMARY KEY,
				date TEXT NOT NULL,
				summary TEXT NOT NULL,
				records TEXT NOT NULL,
				user_id TEXT NOT NULL,
				ride_ref TEXT,
				strava_activity_id TEXT,
				wahoo_activity_id TEXT,
				intervals_icu_activity_id TEXT
			);
		`);
		const settingsRepo = createProactiveSettingsRepo(db);
		settingsRepo.update("u1", { enabled: true }, now);
		const triggerRepo = createCoachTriggerRepo(db);
		const addRide = (
			id: string,
			timestamp: string,
			rideRef = `fit:${timestamp}:600`,
		) => {
			const summary = {
				date: timestamp.slice(0, 10),
				totalTimerTime: 600,
				totalDistanceKm: 30,
				avgPower: 200,
				normalizedPower: 210,
				maxPower: 300,
				avgHeartRate: 150,
				maxHeartRate: 170,
				avgCadence: 85,
				normalizedCadence: 85,
				totalWork: 100,
				peak1minPower: 250,
				peak5minPower: 240,
				peak20minPower: 230,
			};
			db.prepare(
				`INSERT INTO activities (id, date, summary, records, user_id, ride_ref)
				 VALUES (?, ?, ?, ?, 'u1', ?)`,
			).run(
				id,
				summary.date,
				JSON.stringify(summary),
				JSON.stringify([{ timestamp, elapsedSeconds: 0 }]),
				rideRef,
			);
		};
		return { db, settingsRepo, triggerRepo, addRide };
	}

	it("queues a fresh ride once and skips old or disabled rides", () => {
		const h = setup();
		h.addRide("fresh", "2026-12-16T09:00:00.000Z", "strava:1");
		h.addRide("old", "2026-12-13T09:00:00.000Z", "strava:2");
		const deps = {
			triggerRepo: h.triggerRepo,
			settingsRepo: h.settingsRepo,
			getTimezone: () => "UTC",
			now: new Date("2026-12-16T10:00:00.000Z"),
			database: h.db,
		};
		expect(maybeEnqueueRideDebrief("u1", "fresh", deps)).toBe(true);
		expect(maybeEnqueueRideDebrief("u1", "fresh", deps)).toBe(true);
		const triggers = h.triggerRepo.listDue("2026-12-16T10:00:00.000Z");
		expect(triggers).toHaveLength(1);
		expect(triggers[0]?.dedupeKey).toBe("ride_debrief:strava:1");
		expect(triggers[0]?.payload).toEqual({
			rideKey: "strava:1",
			activityId: "fresh",
		});
		expect(maybeEnqueueRideDebrief("u1", "old", deps)).toBe(false);

		h.settingsRepo.update(
			"u1",
			{ kinds: { rideDebrief: false } },
			new Date("2026-12-16T10:00:00.000Z"),
		);
		h.addRide("fresh2", "2026-12-16T09:30:00.000Z", "strava:3");
		expect(maybeEnqueueRideDebrief("u1", "fresh2", deps)).toBe(false);
	});
});

describe("enqueueReadiness", () => {
	function setup() {
		const db = createTestDb();
		const settingsRepo = createProactiveSettingsRepo(db);
		settingsRepo.update(
			"u1",
			{ enabled: true },
			new Date("2026-12-16T07:00:00.000Z"),
		);
		const triggerRepo = createCoachTriggerRepo(db);
		return { db, settingsRepo, triggerRepo };
	}

	it("only enqueues when fresh health for today exists, and re-arms retryable skips", () => {
		const h = setup();
		let fresh = false;
		const deps = {
			triggerRepo: h.triggerRepo,
			settingsRepo: h.settingsRepo,
			getTimezone: () => "UTC",
			hasHealth: () => fresh,
			now: new Date("2026-12-16T08:00:00.000Z"),
		};
		expect(enqueueReadiness("u1", deps)).toBe(false);
		expect(
			h.triggerRepo.getByDedupeKey("u1", "readiness:2026-12-16"),
		).toBeNull();

		fresh = true;
		expect(enqueueReadiness("u1", deps)).toBe(true);
		const trigger = h.triggerRepo.getByDedupeKey("u1", "readiness:2026-12-16");
		if (!trigger) throw new Error("expected trigger");
		h.triggerRepo.markSkipped(trigger.id, "no_health");
		expect(enqueueReadiness("u1", deps)).toBe(true);
		expect(
			h.triggerRepo.getByDedupeKey("u1", "readiness:2026-12-16")?.status,
		).toBe("pending");

		h.triggerRepo.markSkipped(trigger.id, "no_planned_workout");
		expect(enqueueReadiness("u1", deps)).toBe(false);
		expect(
			h.triggerRepo.getByDedupeKey("u1", "readiness:2026-12-16")?.status,
		).toBe("skipped");
	});
});
