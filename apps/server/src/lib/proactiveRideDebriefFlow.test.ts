import { describe, expect, it } from "bun:test";
import type { ActivitySummary, StoredRecord } from "@fit-analyzer/shared";
import { createTestDb } from "./testDb.js";
import { createCoachCheckinRepo } from "./coachCheckinRepo.js";
import { createCoachTriggerRepo } from "./coachTriggerRepo.js";
import { createProactiveSettingsRepo } from "./proactiveSettings.js";
import { maybeEnqueueRideDebrief } from "./proactiveTriggers.js";
import { importActivity } from "./activityImporter.js";
import { ACTIVITY_TOMBSTONE_SCHEMA } from "./activityTombstones.js";
import { createCoachRoutes } from "../routes/coach.js";
import { loadProactiveActivityByRideKey } from "./proactiveActivityQueries.js";

const NOW = new Date("2026-12-16T10:00:00.000Z");
const RIDE_TIME = "2026-12-16T09:00:00.000Z";

function summary(overrides: Partial<ActivitySummary> = {}): ActivitySummary {
	return {
		date: "2026-12-16",
		totalTimerTime: 600,
		totalDistanceKm: 30,
		avgPower: 200,
		normalizedPower: 210,
		maxPower: 350,
		avgHeartRate: 150,
		maxHeartRate: 170,
		avgCadence: 85,
		normalizedCadence: 85,
		totalWork: 120,
		peak1minPower: 300,
		peak5minPower: 250,
		peak20minPower: 220,
		...overrides,
	};
}

function records(): StoredRecord[] {
	return [
		{
			timestamp: RIDE_TIME,
			elapsedSeconds: 0,
			power: 200,
			heartRate: 150,
			cadence: 85,
			speed: 30,
			gradient: 0,
			lat: null,
			lng: null,
		},
	];
}

const noSideEffects = {
	notifyWaxedChain: async () => {},
	maybeUpdateAthleteLocation: () => {},
	queueAnalysis: () => {},
	queueDescription: () => {},
};

function setup() {
	const db = createTestDb();
	db.exec(ACTIVITY_TOMBSTONE_SCHEMA);
	db.exec(`
		CREATE TABLE activities (
			id TEXT PRIMARY KEY,
			date TEXT NOT NULL,
			summary TEXT NOT NULL,
			records TEXT NOT NULL,
			laps TEXT NOT NULL,
			intervals TEXT NOT NULL DEFAULT '[]',
			interval_minutes TEXT NOT NULL DEFAULT '',
			custom_ranges TEXT NOT NULL DEFAULT '[]',
			user_id TEXT NOT NULL DEFAULT '',
			created_at TEXT NOT NULL DEFAULT (datetime('now')),
			analysis TEXT,
			analysis_tool_calls TEXT,
			strava_activity_id TEXT,
			wahoo_activity_id TEXT,
			intervals_icu_activity_id TEXT,
			ride_ref TEXT
		);
	`);
	const triggerRepo = createCoachTriggerRepo(db);
	const checkinRepo = createCoachCheckinRepo(db);
	const settingsRepo = createProactiveSettingsRepo(db);
	settingsRepo.update("u1", { enabled: true }, NOW);
	return { db, triggerRepo, checkinRepo, settingsRepo };
}

function rideRefOf(db: ReturnType<typeof createTestDb>, id: string): string {
	return (
		db.prepare("SELECT ride_ref FROM activities WHERE id = ?").get(id) as {
			ride_ref: string;
		}
	).ride_ref;
}

describe("ride debrief flow across re-imports", () => {
	it("keeps one check-in and resolves the valid activity link after FIT stamp and re-import", async () => {
		const { db, triggerRepo, checkinRepo, settingsRepo } = setup();

		const fit = await importActivity(
			db,
			{
				source: "fit-upload",
				sourceActivityId: "upload-1",
				records: records(),
				summary: summary(),
				laps: [],
				userId: "u1",
				timezone: "UTC",
			},
			{ sideEffects: noSideEffects },
		);
		const fitId = fit.id;
		if (!fitId) throw new Error("expected FIT row id");
		const rideRef = rideRefOf(db, fitId);
		expect(rideRef).toBe(`fit:${RIDE_TIME}:600`);

		const enqueueDeps = {
			database: db,
			triggerRepo,
			settingsRepo,
			getTimezone: () => "UTC",
			now: NOW,
		};
		expect(maybeEnqueueRideDebrief("u1", fitId, enqueueDeps)).toBe(true);
		const trigger = triggerRepo.listDue(NOW.toISOString())[0];
		if (!trigger) throw new Error("expected ride debrief trigger");
		expect(trigger.dedupeKey).toBe(`ride_debrief:${rideRef}`);
		triggerRepo.claim(trigger.id);
		triggerRepo.completeTriggerWithCheckin({
			id: "checkin-1",
			triggerId: trigger.id,
			userId: "u1",
			kind: "ride_debrief",
			title: "Ride debrief · Endurance",
			body: "Good ride.",
			toolCalls: [],
			subject: { type: "ride", rideKey: rideRef },
			pushStatus: "none",
			createdAt: NOW.toISOString(),
		});

		// intervals.icu stamps the existing FIT row.
		const stamp = await importActivity(
			db,
			{
				source: "intervals-icu",
				sourceActivityId: "i-777",
				records: records(),
				summary: summary(),
				laps: [],
				userId: "u1",
				timezone: "UTC",
			},
			{ sideEffects: noSideEffects },
		);
		expect(stamp.status).toBe("skipped");
		expect(stamp.id).toBe(fitId);
		expect(rideRefOf(db, fitId)).toBe(rideRef);

		// Regenerating the analysis replaces the local row (new id) but keeps
		// the stable ride reference; a re-analysis hook must not duplicate it.
		const reimport = await importActivity(
			db,
			{
				source: "intervals-icu",
				sourceActivityId: "i-777",
				records: records(),
				summary: summary({ totalDistanceKm: 31 }),
				laps: [],
				userId: "u1",
				timezone: "UTC",
			},
			{ sideEffects: noSideEffects },
		);
		expect(reimport.status).toBe("updated");
		const newId = reimport.id;
		if (!newId) throw new Error("expected updated row id");
		expect(newId).not.toBe(fitId);
		expect(rideRefOf(db, newId)).toBe(rideRef);
		expect(maybeEnqueueRideDebrief("u1", newId, enqueueDeps)).toBe(true);

		const triggerCount = db
			.prepare("SELECT COUNT(*) AS c FROM coach_triggers WHERE user_id = ?")
			.get("u1") as { c: number };
		const checkinCount = db
			.prepare("SELECT COUNT(*) AS c FROM coach_checkins WHERE user_id = ?")
			.get("u1") as { c: number };
		expect(triggerCount.c).toBe(1);
		expect(checkinCount.c).toBe(1);

		const app = createCoachRoutes({
			checkinRepo,
			getTimezone: () => "UTC",
			resolveActivityIdsByRideKeys: async (userId, rideKeys) => {
				const map = new Map<string, string>();
				for (const rideKey of rideKeys) {
					const activity = loadProactiveActivityByRideKey(userId, rideKey, db);
					if (activity) map.set(rideKey, activity.id);
				}
				return map;
			},
			resolveRideKeyForActivity: async (userId, activityId) => {
				const row = db
					.prepare(
						"SELECT ride_ref FROM activities WHERE id = ? AND user_id = ?",
					)
					.get(activityId, userId) as { ride_ref: string | null } | undefined;
				return row?.ride_ref ?? null;
			},
		});
		const res = await app.request(`/checkins?activityId=${newId}`, {
			headers: { "x-authentik-username": "u1" },
		});
		expect(res.status).toBe(200);
		const body = (await res.json()) as {
			checkins: Array<{
				id: string;
				activityId: string | null;
				action: { label: string; to: string } | null;
			}>;
		};
		expect(body.checkins).toHaveLength(1);
		expect(body.checkins[0]?.id).toBe("checkin-1");
		expect(body.checkins[0]?.activityId).toBe(newId);
		expect(body.checkins[0]?.action).toEqual({
			label: "Open activity",
			to: `/activity/${newId}`,
		});
	});
});
