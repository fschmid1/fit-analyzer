import { Database } from "bun:sqlite";
import {
	importActivity,
	isActivityKnown,
	type ImportPayload,
	type ImportSideEffects,
} from "./activityImporter.js";
import { intervalsIcuActivityToPayload } from "./intervalsIcuImportAdapter.js";
import {
	ACTIVITY_TOMBSTONE_SCHEMA,
	deleteActivity,
} from "./activityTombstones.js";
import {
	BIKING_WORKOUT_TYPE_FAMILY_ID,
	BIKING_WORKOUT_TYPE_IDS,
	isBikingWorkout,
	wahooWorkoutToPayload,
	type WahooWorkout,
	type WahooWorkoutSummary,
} from "./wahooImportAdapter.js";
import {
	buildLaps,
	buildRecords,
	buildSummary,
	stravaActivityToPayload,
	type StravaActivity,
	type StravaStreams,
} from "./stravaImportAdapter.js";
import type {
	ActivitySummary,
	LapMarker,
	StoredRecord,
} from "@fit-analyzer/shared";
import { describe, expect, it, mock } from "bun:test";

// ─── Test database helpers ────────────────────────────────────────────────────

/**
 * Build an in-memory SQLite database with the subset of the production schema
 * that `importActivity` touches (activities table + dedup indexes).
 */
function makeTestDb(): Database {
	const db = new Database(":memory:");
	db.exec("PRAGMA foreign_keys = ON");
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
      analysis_status TEXT,
      strava_activity_id TEXT,
      wahoo_activity_id TEXT,
      intervals_icu_activity_id TEXT,
      ride_ref TEXT,
      ride_metrics TEXT,
      started_at TEXT,
      ended_at TEXT
    );
    CREATE UNIQUE INDEX idx_activities_strava_id
      ON activities(user_id, strava_activity_id)
      WHERE strava_activity_id IS NOT NULL;
    CREATE UNIQUE INDEX idx_activities_wahoo_id
      ON activities(user_id, wahoo_activity_id)
      WHERE wahoo_activity_id IS NOT NULL;
  `);
	db.exec(ACTIVITY_TOMBSTONE_SCHEMA);
	return db;
}

/** Minimal valid StoredRecord at elapsed second `s`. */
function recordAt(elapsed: number): StoredRecord {
	return {
		timestamp: new Date(Date.UTC(2025, 0, 1, 0, 0, elapsed)).toISOString(),
		elapsedSeconds: elapsed,
		power: 200,
		heartRate: 150,
		cadence: 80,
		speed: 25,
		gradient: 0,
		lat: null,
		lng: null,
	};
}

function makeSummary(date = "2025-01-01"): ActivitySummary {
	return {
		date,
		totalTimerTime: 600,
		totalDistanceKm: 41.7,
		avgPower: 200,
		normalizedPower: 210,
		maxPower: 350,
		avgHeartRate: 150,
		maxHeartRate: 170,
		avgCadence: 80,
		normalizedCadence: 81,
		totalWork: 120_000,
		peak1minPower: 300,
		peak5minPower: 260,
		peak20minPower: 230,
		locationCity: null,
		locationState: null,
		locationCountry: null,
	};
}

function makeLaps(): LapMarker[] {
	return [
		{
			startSeconds: 0,
			endSeconds: 600,
			avgPower: 200,
			avgHeartRate: 150,
			avgCadence: 80,
		},
	];
}

function makePayload(overrides: Partial<ImportPayload> = {}): ImportPayload {
	return {
		source: "strava",
		sourceActivityId: "strava-123",
		records: [recordAt(0), recordAt(1), recordAt(2)],
		summary: makeSummary(),
		laps: makeLaps(),
		userId: "user-1",
		...overrides,
	};
}

/** Build a side-effect fake that records every call. */
function recordingSideEffects(): {
	sideEffects: Partial<ImportSideEffects>;
	notifyCalls: { userId: string; records: StoredRecord[] }[];
	locationCalls: string[];
	analysisCalls: { userId: string; activityId: string }[];
	throwInNotify: boolean;
} {
	const notifyCalls: { userId: string; records: StoredRecord[] }[] = [];
	const locationCalls: string[] = [];
	const analysisCalls: { userId: string; activityId: string }[] = [];
	let throwInNotify = false;
	const sideEffects: Partial<ImportSideEffects> = {
		notifyWaxedChain: mock(async (userId, records) => {
			notifyCalls.push({ userId, records });
			if (throwInNotify) throw new Error("notify-fail");
		}),
		maybeUpdateAthleteLocation: mock((userId) => {
			locationCalls.push(userId);
		}),
		queueAnalysis: mock((userId, activityId) => {
			analysisCalls.push({ userId, activityId });
		}),
	};
	return {
		sideEffects,
		notifyCalls,
		locationCalls,
		analysisCalls,
		get throwInNotify() {
			return throwInNotify;
		},
		set throwInNotify(v: boolean) {
			throwInNotify = v;
		},
	};
}

function readRow(db: Database, id: string) {
	return db
		.prepare(
			"SELECT id, date, summary, records, laps, user_id, strava_activity_id, wahoo_activity_id, intervals_icu_activity_id, ride_ref FROM activities WHERE id = ?",
		)
		.get(id) as {
		id: string;
		date: string;
		summary: string;
		records: string;
		laps: string;
		user_id: string;
		strava_activity_id: string | null;
		wahoo_activity_id: string | null;
		intervals_icu_activity_id: string | null;
		ride_ref: string | null;
	};
}

/** Assert the import result has an id and return it (narrows the type). */
function expectId(result: { id: string | null }): string {
	expect(result.id).toBeString();
	return result.id as string;
}

function countRows(
	db: Database,
	userId: string,
	sourceActivityId: string,
): number {
	const row = db
		.prepare(
			"SELECT COUNT(*) as c FROM activities WHERE user_id = ? AND (strava_activity_id = ? OR wahoo_activity_id = ?)",
		)
		.get(userId, sourceActivityId, sourceActivityId) as { c: number };
	return row.c;
}

// ─── importActivity ───────────────────────────────────────────────────────────

describe("importActivity", () => {
	it("inserts a new row with the correct source tag", async () => {
		const db = makeTestDb();
		const fx = recordingSideEffects();
		const payload = makePayload();

		const result = await importActivity(db, payload, {
			sideEffects: fx.sideEffects,
		});

		expect(result.status).toBe("imported");

		const row = readRow(db, expectId(result));
		expect(row.user_id).toBe("user-1");
		expect(row.date).toBe("2025-01-01");
		expect(row.strava_activity_id).toBe("strava-123");
		expect(row.wahoo_activity_id).toBeNull();
		expect(JSON.parse(row.summary)).toEqual(payload.summary);
		expect(JSON.parse(row.records)).toEqual(payload.records);
		expect(JSON.parse(row.laps)).toEqual(payload.laps);
	});

	it("tags wahoo source with wahoo_activity_id", async () => {
		const db = makeTestDb();
		const fx = recordingSideEffects();
		const payload = makePayload({
			source: "wahoo",
			sourceActivityId: "wahoo-456",
		});

		const result = await importActivity(db, payload, {
			sideEffects: fx.sideEffects,
		});

		expect(result.status).toBe("imported");
		const row = readRow(db, expectId(result));
		expect(row.strava_activity_id).toBeNull();
		expect(row.wahoo_activity_id).toBe("wahoo-456");
	});

	it("re-import updates the existing row in place", async () => {
		const db = makeTestDb();
		const fx = recordingSideEffects();
		const payload = makePayload();

		const first = await importActivity(db, payload, {
			sideEffects: fx.sideEffects,
		});
		expect(first.status).toBe("imported");

		db.run(
			`UPDATE activities SET intervals = '[1]', custom_ranges = '[2]',
			   interval_minutes = '5', analysis = 'report', ride_metrics = '{}',
			   created_at = 'then'`,
		);

		// New summary data — re-import should replace, not duplicate.
		const updatedPayload = makePayload({
			summary: makeSummary("2025-01-02"),
		});
		const second = await importActivity(db, updatedPayload, {
			sideEffects: fx.sideEffects,
		});

		expect(second.status).toBe("updated");
		expect(second.id).toBe(first.id);
		expect(countRows(db, "user-1", "strava-123")).toBe(1);
		expect(readRow(db, expectId(second)).date).toBe("2025-01-02");
		// What the athlete and the coach added stays; derived values start over.
		expect(
			db
				.prepare(
					`SELECT intervals, custom_ranges, interval_minutes, analysis,
					        ride_metrics, created_at, ride_ref FROM activities`,
				)
				.get(),
		).toEqual({
			intervals: "[1]",
			custom_ranges: "[2]",
			interval_minutes: "5",
			analysis: "report",
			ride_metrics: null,
			created_at: "then",
			ride_ref: "strava:strava-123",
		});
	});

	it("fit-upload source never dedups — always inserts a fresh row", async () => {
		const db = makeTestDb();
		const fx = recordingSideEffects();

		const a = await importActivity(
			db,
			makePayload({ source: "fit-upload", sourceActivityId: "upload-1" }),
			{ sideEffects: fx.sideEffects },
		);
		const b = await importActivity(
			db,
			makePayload({ source: "fit-upload", sourceActivityId: "upload-2" }),
			{ sideEffects: fx.sideEffects },
		);

		expect(a.status).toBe("imported");
		expect(b.status).toBe("imported");
		expect(a.id).not.toBe(b.id);
		// fit-upload rows have NULL dedup columns
		const aId = expectId(a);
		const bId = expectId(b);
		expect(readRow(db, aId).strava_activity_id).toBeNull();
		expect(readRow(db, aId).wahoo_activity_id).toBeNull();
		expect(readRow(db, bId).strava_activity_id).toBeNull();
	});

	it("stamps the intervals.icu id on an existing same ride instead of duplicating", async () => {
		const db = makeTestDb();
		const fx = recordingSideEffects();

		const stravaRow = await importActivity(
			db,
			makePayload({ source: "strava", sourceActivityId: "strava-123" }),
			{ sideEffects: fx.sideEffects },
		);
		const stravaId = expectId(stravaRow);

		// Same start (within a minute) and the same duration.
		const icuPayload = makePayload({
			source: "intervals-icu",
			sourceActivityId: "i-999",
			records: [recordAt(30), recordAt(31), recordAt(32)],
		});
		const result = await importActivity(db, icuPayload, {
			sideEffects: fx.sideEffects,
		});

		expect(result.status).toBe("skipped");
		expect(result.id).toBe(stravaId);
		expect(readRow(db, stravaId).intervals_icu_activity_id).toBe("i-999");
		// No second row was inserted.
		expect(
			(
				db
					.prepare("SELECT COUNT(*) as c FROM activities WHERE user_id = ?")
					.get("user-1") as { c: number }
			).c,
		).toBe(1);
	});

	it("keeps a FIT upload that was linked to intervals.icu when that ride changes there", async () => {
		const db = makeTestDb();
		const fx = recordingSideEffects();
		const fitRow = await importActivity(
			db,
			makePayload({
				source: "fit-upload",
				sourceActivityId: "upload-1",
			}),
			{ sideEffects: fx.sideEffects },
		);
		const fitId = expectId(fitRow);
		const originalRef = readRow(db, fitId).ride_ref;
		expect(originalRef).toBe(
			`fit:${recordAt(0).timestamp}:${makeSummary().totalTimerTime}`,
		);

		const stamped = await importActivity(
			db,
			makePayload({
				source: "intervals-icu",
				sourceActivityId: "i-777",
			}),
			{ sideEffects: fx.sideEffects },
		);
		expect(stamped.status).toBe("skipped");
		expect(readRow(db, fitId).ride_ref).toBe(originalRef);

		const again = await importActivity(
			db,
			makePayload({
				source: "intervals-icu",
				sourceActivityId: "i-777",
				summary: { ...makeSummary(), totalDistanceKm: 42.1 },
			}),
			{ sideEffects: fx.sideEffects },
		);
		expect(again).toEqual({ status: "skipped", id: fitId });
		expect(readRow(db, fitId).ride_ref).toBe(originalRef);
	});

	it("does not merge intervals.icu rides that start at a different time", async () => {
		const db = makeTestDb();
		const fx = recordingSideEffects();

		const stravaRow = await importActivity(
			db,
			makePayload({ source: "strava", sourceActivityId: "strava-123" }),
			{ sideEffects: fx.sideEffects },
		);

		const icuPayload = makePayload({
			source: "intervals-icu",
			sourceActivityId: "i-999",
			records: [recordAt(10 * 60), recordAt(10 * 60 + 1)],
			summary: { ...makeSummary(), totalTimerTime: 601 },
		});
		const result = await importActivity(db, icuPayload, {
			sideEffects: fx.sideEffects,
		});

		expect(result.status).toBe("imported");
		expect(result.id).not.toBe(stravaRow.id);
		expect(
			readRow(db, expectId(stravaRow)).intervals_icu_activity_id,
		).toBeNull();
	});

	it("does not collide across sources that happen to share a sourceActivityId", async () => {
		const db = makeTestDb();
		const fx = recordingSideEffects();

		const stravaRow = await importActivity(
			db,
			makePayload({ source: "strava", sourceActivityId: "shared-99" }),
			{ sideEffects: fx.sideEffects },
		);
		const wahooRow = await importActivity(
			db,
			makePayload({
				source: "wahoo",
				sourceActivityId: "shared-99",
				records: [recordAt(3600), recordAt(3601)],
			}),
			{ sideEffects: fx.sideEffects },
		);

		expect(stravaRow.status).toBe("imported");
		expect(wahooRow.status).toBe("imported");
		expect(stravaRow.id).not.toBe(wahooRow.id);
		expect(readRow(db, expectId(stravaRow)).strava_activity_id).toBe(
			"shared-99",
		);
		expect(readRow(db, expectId(wahooRow)).wahoo_activity_id).toBe("shared-99");
	});

	it("fires every side effect after commit", async () => {
		const db = makeTestDb();
		const fx = recordingSideEffects();
		const payload = makePayload();

		const result = await importActivity(db, payload, {
			sideEffects: fx.sideEffects,
		});

		expect(fx.notifyCalls).toHaveLength(1);
		expect(fx.notifyCalls[0].userId).toBe("user-1");
		expect(fx.notifyCalls[0].records).toEqual(payload.records);
		expect(fx.locationCalls).toEqual(["user-1"]);
		expect(fx.analysisCalls).toEqual([
			{ userId: "user-1", activityId: expectId(result) },
		]);
	});

	it("queues an analysis for every ride that is new to the store, never for a skip", async () => {
		const db = makeTestDb();
		const fx = recordingSideEffects();
		const payload = makePayload();

		const first = await importActivity(db, payload, {
			sideEffects: fx.sideEffects,
		});
		// Same content again: nothing new was stored, so nothing to analyse.
		await importActivity(db, payload, { sideEffects: fx.sideEffects });
		// Changed content needs a new report on the same row.
		const updated = await importActivity(
			db,
			makePayload({ summary: makeSummary("2025-01-02") }),
			{ sideEffects: fx.sideEffects },
		);

		expect(fx.analysisCalls.map((c) => c.activityId)).toEqual([
			expectId(first),
			expectId(updated),
		]);
	});

	it("does not abort when queueAnalysis throws", async () => {
		const db = makeTestDb();
		const fx = recordingSideEffects();
		const throwing = {
			...fx.sideEffects,
			queueAnalysis: mock(() => {
				throw new Error("queue-fail");
			}),
		};

		const result = await importActivity(db, makePayload(), {
			sideEffects: throwing,
		});

		expect(result.status).toBe("imported");
		expect(readRow(db, expectId(result)).user_id).toBe("user-1");
	});

	it("does not abort when notifyWaxedChain throws", async () => {
		const db = makeTestDb();
		const fx = recordingSideEffects();
		fx.throwInNotify = true;

		const result = await importActivity(db, makePayload(), {
			sideEffects: fx.sideEffects,
		});

		// Row is still persisted even though the side effect threw.
		expect(result.status).toBe("imported");
		expect(readRow(db, expectId(result)).user_id).toBe("user-1");
		// Location side effect still ran.
		expect(fx.locationCalls).toEqual(["user-1"]);
	});

	it("skips when re-importing identical content", async () => {
		const db = makeTestDb();
		const fx = recordingSideEffects();
		const payload = makePayload();

		const first = await importActivity(db, payload, {
			sideEffects: fx.sideEffects,
		});
		expect(first.status).toBe("imported");
		const firstId = expectId(first);

		// Re-import the exact same payload. The importer should detect identical
		// content and skip, leaving the original row untouched.
		const second = await importActivity(db, payload, {
			sideEffects: fx.sideEffects,
		});

		expect(second.status).toBe("skipped");
		expect(second.id).toBe(firstId);
		expect(readRow(db, firstId).id).toBe(firstId);
		// Side effects fired exactly once (on the first import), not twice.
		expect(fx.notifyCalls).toHaveLength(1);
		expect(fx.locationCalls).toEqual(["user-1"]);
	});

	it("updates when re-importing with changed records (not a skip)", async () => {
		const db = makeTestDb();
		const fx = recordingSideEffects();
		const payload = makePayload();

		const first = await importActivity(db, payload, {
			sideEffects: fx.sideEffects,
		});

		// Same sourceActivityId, different records.
		const changed = makePayload({
			records: [recordAt(0), recordAt(1), recordAt(2), recordAt(3)],
		});
		const second = await importActivity(db, changed, {
			sideEffects: fx.sideEffects,
		});

		expect(second).toEqual({ status: "updated", id: expectId(first) });
	});

	it("keeps the stored ride when a re-import arrives without records", async () => {
		const db = makeTestDb();
		const fx = recordingSideEffects();
		const options = { sideEffects: fx.sideEffects };
		const id = expectId(await importActivity(db, makePayload(), options));

		const result = await importActivity(
			db,
			makePayload({ records: [], laps: [] }),
			options,
		);

		expect(result).toEqual({ status: "skipped", id });
		expect(JSON.parse(readRow(db, id).records)).toHaveLength(3);
	});

	it("drops a report written without records once they arrive", async () => {
		const db = makeTestDb();
		const { sideEffects } = recordingSideEffects();
		const base = { source: "strava", sourceActivityId: "s1" } as const;
		const first = await importActivity(
			db,
			makePayload({ ...base, records: [] }),
			{ sideEffects },
		);
		db.prepare(
			"UPDATE activities SET analysis = 'no data', analysis_status = 'done' WHERE id = ?",
		).run(first.id);

		await importActivity(db, makePayload(base), { sideEffects });

		expect(
			db
				.prepare(
					"SELECT analysis, analysis_status FROM activities WHERE id = ?",
				)
				.get(first.id),
		).toEqual({ analysis: null, analysis_status: null });
	});

	it("fills in a ride that was stored without records", async () => {
		const db = makeTestDb();
		const fx = recordingSideEffects();
		const options = { sideEffects: fx.sideEffects };
		await importActivity(db, makePayload({ records: [] }), options);

		const result = await importActivity(db, makePayload(), options);
		expect(result.status).toBe("updated");
		// The chain only now learns the distance.
		expect(fx.notifyCalls.map((c) => c.records.length)).toEqual([0, 3]);
	});

	it("counts chain distance once, not again on a re-import", async () => {
		const db = makeTestDb();
		const fx = recordingSideEffects();
		const options = { sideEffects: fx.sideEffects };
		await importActivity(db, makePayload(), options);
		const second = await importActivity(
			db,
			makePayload({ summary: { ...makeSummary(), avgPower: 201 } }),
			options,
		);

		expect(second.status).toBe("updated");
		expect(fx.notifyCalls).toHaveLength(1);
	});

	it("never re-imports a deleted ride under any provider id it carried", async () => {
		const db = makeTestDb();
		const options = { sideEffects: recordingSideEffects().sideEffects };
		const fromIcu = makePayload({
			source: "intervals-icu",
			sourceActivityId: "i-999",
		});
		await importActivity(db, makePayload(), options);
		// Stamps i-999 on the Strava row; a later update must keep that stamp.
		await importActivity(db, fromIcu, options);
		const updated = await importActivity(
			db,
			makePayload({ summary: { ...makeSummary(), avgPower: 201 } }),
			options,
		);
		const id = expectId(updated);
		expect(readRow(db, id).intervals_icu_activity_id).toBe("i-999");

		expect(deleteActivity(db, "someone-else", id)).toBe(false);
		expect(deleteActivity(db, "user-1", id)).toBe(true);

		const skipped = { status: "skipped" as const, id: null };
		expect(await importActivity(db, fromIcu, options)).toEqual(skipped);
		expect(await importActivity(db, makePayload(), options)).toEqual(skipped);
		expect(isActivityKnown(db, "intervals-icu", "i-999", "user-1")).toBe(true);
		// Another athlete, and a manual upload, are unaffected.
		for (const payload of [
			makePayload({ userId: "user-2" }),
			makePayload({ source: "fit-upload" }),
		]) {
			expect((await importActivity(db, payload, options)).status).toBe(
				"imported",
			);
		}
	});
});

// ─── Same ride from several providers ─────────────────────────────────────────

/** One ride as each provider's real adapter delivers it. */
const RIDE_SECONDS = 3600;

async function fromStrava(
	startUtc: string,
	id = 111,
	durationSeconds = RIDE_SECONDS,
): Promise<ImportPayload> {
	const result = await stravaActivityToPayload("user-1", id, "tok", {
		fetchActivity: async () => ({
			id,
			name: "Ride",
			type: "Ride",
			sport_type: "Ride",
			start_date: startUtc,
			moving_time: durationSeconds,
			elapsed_time: durationSeconds + 300,
			distance: 30_000,
		}),
		fetchStreams: async () => ({
			time: { type: "time", data: [0, 1, 2] },
			watts: { type: "watts", data: [200, 210, 220] },
		}),
		fetchLaps: async () => [],
	});
	if ("skipped" in result) throw new Error(result.skipped);
	return result.payload;
}

async function fromIntervals(
	startLocal: string,
	timezone: string,
): Promise<ImportPayload> {
	const realFetch = globalThis.fetch;
	globalThis.fetch = (async () =>
		Response.json([
			{ type: "time", data: [0, 1, 2] },
			{ type: "watts", data: [201, 211, 221] },
		])) as unknown as typeof fetch;
	try {
		const result = await intervalsIcuActivityToPayload(
			"user-1",
			"key",
			{
				id: "i222",
				type: "Ride",
				start_date_local: startLocal,
				moving_time: RIDE_SECONDS + 20,
				distance: 30_010,
			},
			timezone,
		);
		if ("skipped" in result) throw new Error(result.skipped);
		return result.payload;
	} finally {
		globalThis.fetch = realFetch;
	}
}

async function fromWahoo(startUtc: string): Promise<ImportPayload> {
	const start = new Date(startUtc);
	const result = await wahooWorkoutToPayload(
		"user-1",
		{
			id: 333,
			workout_type_id: 15,
			workout_summary: { file: { url: "https://wahoo.example/333.fit" } },
		} as WahooWorkout,
		{
			downloader: { downloadFit: async () => new ArrayBuffer(0) },
			parser: {
				parse: () => ({
					records: [0, 1, 2].map((elapsed) => ({
						...recordAt(elapsed),
						timestamp: new Date(start.getTime() + elapsed * 1000),
					})),
					// The FIT parser dates a ride by its UTC day.
					summary: {
						...makeSummary(startUtc.slice(0, 10)),
						totalTimerTime: RIDE_SECONDS,
					},
					laps: [],
				}),
			},
		},
	);
	if ("skipped" in result) throw new Error(result.skipped);
	return result.payload;
}

describe("importActivity links the same ride across providers", () => {
	function setup() {
		const db = makeTestDb();
		const fx = recordingSideEffects();
		const described: string[] = [];
		const sideEffects: Partial<ImportSideEffects> = {
			...fx.sideEffects,
			queueDescription: (_userId, activityId) => {
				described.push(activityId);
			},
		};
		return {
			db,
			fx,
			described,
			run: (payload: ImportPayload) =>
				importActivity(db, payload, { sideEffects }),
			rows: () =>
				(
					db.prepare("SELECT COUNT(*) AS c FROM activities").get() as {
						c: number;
					}
				).c,
		};
	}

	// The UTC day differs from the local day in the last two.
	const starts = [
		["Europe/Zurich", "2026-07-15T08:00:00", "2026-07-15T06:00:00Z"],
		["Europe/Zurich", "2026-07-15T00:30:00", "2026-07-14T22:30:00Z"],
		["America/Los_Angeles", "2026-07-14T18:00:00", "2026-07-15T01:00:00Z"],
	] as const;

	it.each(starts)(
		"in %s at %s, whichever provider delivers it first",
		async (timezone, local, utc) => {
			const payloads = [
				await fromStrava(utc),
				await fromIntervals(local, timezone),
				await fromWahoo(utc),
			];
			for (const order of [
				[0, 1, 2],
				[0, 2, 1],
				[1, 0, 2],
				[1, 2, 0],
				[2, 0, 1],
				[2, 1, 0],
			]) {
				const { db, fx, run, rows } = setup();
				const [first, ...later] = order.map((index) => payloads[index]);
				const id = expectId(await run(first));
				const stored = readRow(db, id);
				for (const payload of later) {
					expect(await run(payload)).toEqual({ status: "skipped", id });
				}

				expect(rows()).toBe(1);
				// The first import's data and reference stay; only ids are added.
				expect(readRow(db, id)).toEqual({
					...stored,
					strava_activity_id: "111",
					intervals_icu_activity_id: "i222",
					wahoo_activity_id: "333",
				});
				expect(fx.notifyCalls).toHaveLength(1);
				expect(fx.analysisCalls).toHaveLength(1);
			}
		},
	);

	it("queues one Strava description when a stored ride gets its Strava id", async () => {
		const { run, described } = setup();
		const strava = await fromStrava("2026-07-15T06:00:00Z");
		const id = expectId(
			await run(await fromIntervals("2026-07-15T08:00:00", "Europe/Zurich")),
		);
		described.length = 0;

		await run(strava);
		// Later syncs deliver the linked ride again: no replacement, no publish.
		expect(await run(strava)).toEqual({ status: "skipped", id });
		await run(await fromWahoo("2026-07-15T06:00:00Z"));
		expect(described).toEqual([id]);
	});

	it("still updates a ride from the provider it was first imported from", async () => {
		const { db, run, rows } = setup();
		await run(await fromStrava("2026-07-15T06:00:00Z"));
		await run(await fromIntervals("2026-07-15T08:00:00", "Europe/Zurich"));
		const edited = await fromStrava("2026-07-15T06:00:00Z", 111, 3500);
		const updated = await run(edited);

		expect(updated.status).toBe("updated");
		expect(rows()).toBe(1);
		const row = readRow(db, expectId(updated));
		expect(row.intervals_icu_activity_id).toBe("i222");
		expect(row.ride_ref).toBe("strava:111");
	});

	it("keeps a deleted ride deleted under every linked id", async () => {
		const { db, run, rows } = setup();
		const payloads = [
			await fromIntervals("2026-07-15T08:00:00", "Europe/Zurich"),
			await fromStrava("2026-07-15T06:00:00Z"),
			await fromWahoo("2026-07-15T06:00:00Z"),
		];
		let id = "";
		for (const payload of payloads) id = expectId(await run(payload));
		deleteActivity(db, "user-1", id);

		for (const payload of payloads) {
			expect(await run(payload)).toEqual({ status: "skipped", id: null });
		}
		expect(rows()).toBe(0);
		expect(isActivityKnown(db, "strava", "111", "user-1")).toBe(true);
	});

	it("keeps rides apart that differ in start, length, athlete or provider id", async () => {
		const { run, rows } = setup();
		await run(await fromIntervals("2026-07-15T08:00:00", "Europe/Zurich"));
		const others = [
			await fromStrava("2026-07-15T06:03:00Z", 1),
			await fromStrava("2026-07-15T06:00:00Z", 2, RIDE_SECONDS + 300),
			// The same wall clock in UTC is another instant.
			await fromStrava("2026-07-15T08:00:00Z", 3),
			await fromStrava("2026-07-14T06:00:00Z", 4),
			{ ...(await fromStrava("2026-07-15T06:00:00Z", 5)), userId: "user-2" },
			await fromStrava("2026-07-15T06:00:00Z", 6),
			// Id 6 took the link, so a second Strava activity is its own ride.
			await fromStrava("2026-07-15T06:00:00Z", 7),
		];
		const statuses: string[] = [];
		for (const payload of others) statuses.push((await run(payload)).status);

		expect(statuses).toEqual([
			"imported",
			"imported",
			"imported",
			"imported",
			"imported",
			"skipped",
			"imported",
		]);
		expect(rows()).toBe(7);
	});

	/** The payload with its stops counted differently. */
	const recorded = (
		payload: ImportPayload,
		timerSeconds: number,
		elapsedSeconds: number,
	): ImportPayload => {
		const start = Date.parse(payload.records[0].timestamp);
		return {
			...payload,
			summary: { ...payload.summary, totalTimerTime: timerSeconds },
			records: [0, elapsedSeconds].map((elapsed) => ({
				...recordAt(elapsed),
				timestamp: new Date(start + elapsed * 1000).toISOString(),
			})),
		};
	};
	const UTC = "2026-07-15T06:00:00Z";

	it("links a ride whose stops one provider counts and the other does not", async () => {
		for (const wahooFirst of [true, false]) {
			const { run, rows } = setup();
			const payloads = [
				recorded(await fromWahoo(UTC), 7200, 7200),
				recorded(await fromStrava(UTC), 6900, 7200),
			];
			if (!wahooFirst) payloads.reverse();
			await run(payloads[0]);
			expect((await run(payloads[1])).status).toBe("skipped");
			expect(rows()).toBe(1);
		}
	});

	it("does not link a short aborted recording to the ride after it", async () => {
		const { run, rows } = setup();
		await run(recorded(await fromWahoo(UTC), 60, 60));
		const next = await fromStrava("2026-07-15T06:01:30Z", 1);
		await run(recorded(next, 7200, 7200));
		// Similar lengths do not help when one ended before the other began.
		await run(recorded(await fromStrava("2026-07-15T06:01:10Z", 2), 90, 90));
		expect(rows()).toBe(3);
	});

	it("matches rows stored before the recorded span had its own columns", async () => {
		const { db, run } = setup();
		const id = expectId(await run(recorded(await fromWahoo(UTC), 7200, 7200)));
		db.run("UPDATE activities SET started_at = NULL, ended_at = NULL");
		expect(await run(recorded(await fromStrava(UTC), 6900, 7200))).toEqual({
			status: "skipped",
			id,
		});
	});

	it("links a ride that arrives without records", async () => {
		const { run, rows } = setup();
		const empty = { ...(await fromStrava(UTC)), records: [], laps: [] };
		const id = expectId(await run(await fromWahoo(UTC)));
		expect(await run(empty)).toEqual({ status: "skipped", id });
		expect(await run(await fromStrava(UTC))).toEqual({ status: "skipped", id });
		expect(rows()).toBe(1);
	});

	it("fills in a ride stored without records from the provider that has them", async () => {
		const { db, fx, run, rows } = setup();
		const empty = { ...(await fromStrava(UTC)), records: [], laps: [] };
		const id = expectId(await run(empty));
		expect(await run(await fromWahoo(UTC))).toEqual({ status: "updated", id });
		expect(rows()).toBe(1);
		const row = readRow(db, id);
		expect(JSON.parse(row.records)).toHaveLength(3);
		expect(row.ride_ref).toBe("strava:111");
		expect(row.wahoo_activity_id).toBe("333");
		expect(fx.notifyCalls.map((c) => c.records.length)).toEqual([0, 3]);
		// Still empty at Strava: the records stay.
		expect(await run(empty)).toEqual({ status: "skipped", id });
	});

	it("keeps a deleted ride deleted for a provider that delivers it later", async () => {
		const strava = await fromStrava(UTC);
		for (const source of ["strava", "fit-upload"] as const) {
			const { db, run, rows } = setup();
			const id = expectId(await run({ ...strava, source }));
			deleteActivity(db, "user-1", id);
			expect(await run(await fromWahoo(UTC))).toEqual({
				status: "skipped",
				id: null,
			});
			// The next poll does not even download it.
			expect(isActivityKnown(db, "wahoo", "333", "user-1")).toBe(true);
			expect(rows()).toBe(0);
		}
	});

	it("still imports other rides and new uploads after a deletion", async () => {
		const { db, run } = setup();
		deleteActivity(db, "user-1", expectId(await run(await fromStrava(UTC))));
		for (const other of [
			await fromWahoo("2026-07-15T09:00:00Z"),
			await fromStrava(UTC, 112),
		]) {
			expect((await run(other)).status).toBe("imported");
		}
	});

	it("hands the provider ids to the FIT upload that restores a deleted ride", async () => {
		const { db, run, rows } = setup();
		const strava = await fromStrava(UTC);
		const wahoo = await fromWahoo(UTC);
		await run(strava);
		deleteActivity(db, "user-1", expectId(await run(wahoo)));

		const fit = { ...wahoo, source: "fit-upload" as const };
		const restored = await run(fit);
		expect(restored.status).toBe("imported");
		const id = expectId(restored);
		const row = readRow(db, id);
		expect(row.strava_activity_id).toBe("111");
		expect(row.wahoo_activity_id).toBe("333");
		expect(row.ride_ref).toStartWith("fit:");

		for (const payload of [
			strava,
			wahoo,
			await fromIntervals("2026-07-15T08:00:00", "Europe/Zurich"),
		]) {
			expect(await run(payload)).toEqual({ status: "skipped", id });
		}
		expect(rows()).toBe(1);

		// Deleting it again holds for every provider.
		deleteActivity(db, "user-1", id);
		expect(await run(strava)).toEqual({ status: "skipped", id: null });
		expect(await run(wahoo)).toEqual({ status: "skipped", id: null });
	});

	it("links to the closest start when two rides qualify", async () => {
		const { db, run } = setup();
		await run(await fromStrava("2026-07-15T06:01:30Z", 1));
		const near = await run(await fromStrava("2026-07-15T06:00:05Z", 2));
		await run(await fromIntervals("2026-07-15T08:00:00", "Europe/Zurich"));
		expect(readRow(db, expectId(near)).intervals_icu_activity_id).toBe("i222");
	});
});

// ─── Strava adapter ───────────────────────────────────────────────────────────

describe("stravaActivityToPayload", () => {
	function makeStravaActivity(
		overrides: Partial<StravaActivity> = {},
	): StravaActivity {
		return {
			id: 123,
			name: "Morning Ride",
			type: "Ride",
			sport_type: "Ride",
			start_date: "2025-01-01T08:00:00Z",
			moving_time: 600,
			elapsed_time: 610,
			distance: 41700,
			average_watts: 200,
			max_watts: 350,
			average_heartrate: 150,
			max_heartrate: 170,
			average_cadence: 80,
			kilojoules: 120,
			location_city: "Berlin",
			location_state: "BE",
			location_country: "Germany",
			...overrides,
		};
	}

	function makeStreams(): StravaStreams {
		const time = [0, 1, 2, 3, 4];
		return {
			time: { type: "time", data: time },
			watts: { type: "watts", data: [180, 200, 220, 240, 260] },
			heartrate: { type: "heartrate", data: [140, 145, 150, 155, 160] },
			cadence: { type: "cadence", data: [70, 75, 80, 85, 90] },
			velocity_smooth: { type: "velocity_smooth", data: [6, 7, 8, 9, 10] },
			grade_smooth: { type: "grade_smooth", data: [0, 1, 2, -1, 0] },
			latlng: {
				type: "latlng",
				data: [
					[52.5, 13.4],
					[52.51, 13.41],
					[52.52, 13.42],
					[52.53, 13.43],
					[52.54, 13.44],
				],
			},
		};
	}

	it("returns { skipped: 'not-a-ride' } for a non-ride activity", async () => {
		const fetcher = {
			fetchActivity: async () =>
				makeStravaActivity({ type: "Run", sport_type: "Run" }),
			fetchStreams: async () => ({}),
			fetchLaps: async () => [],
		};
		const result = await stravaActivityToPayload("user-1", 123, "tok", fetcher);
		expect(result).toEqual({ skipped: "not-a-ride" });
	});

	it("transforms a ride into a normalized ImportPayload", async () => {
		const activity = makeStravaActivity();
		const streams = makeStreams();
		const fetcher = {
			fetchActivity: async () => activity,
			fetchStreams: async () => streams,
			fetchLaps: async () => [
				{
					start_index: 0,
					end_index: 4,
					average_watts: 210,
					average_heartrate: 150,
					average_cadence: 80,
				},
			],
		};

		const result = await stravaActivityToPayload("user-1", 123, "tok", fetcher);

		expect("payload" in result).toBe(true);
		if (!("payload" in result)) return;

		const { payload } = result;
		expect(payload.source).toBe("strava");
		expect(payload.sourceActivityId).toBe("123");
		expect(payload.userId).toBe("user-1");
		expect(payload.records).toHaveLength(5);
		expect(payload.records[0].timestamp).toBe(
			new Date(Date.UTC(2025, 0, 1, 8, 0, 0)).toISOString(),
		);
		expect(payload.records[0].elapsedSeconds).toBe(0);
		expect(payload.records[0].power).toBe(180);
		expect(payload.records[4].power).toBe(260);
		expect(payload.summary.date).toBe("2025-01-01");
		expect(payload.summary.totalTimerTime).toBe(600);
		expect(payload.summary.totalDistanceKm).toBe(41.7);
		expect(payload.summary.avgPower).toBe(220); // mean of [180,200,220,240,260]
		expect(payload.summary.maxPower).toBe(260);
		expect(payload.summary.locationCity).toBe("Berlin");
		expect(payload.laps).toHaveLength(1);
		expect(payload.laps[0].startSeconds).toBe(0);
		expect(payload.laps[0].endSeconds).toBe(4);
		expect(payload.laps[0].avgPower).toBe(210);
	});

	it("propagates fetchActivity errors", async () => {
		const fetcher = {
			fetchActivity: async () => {
				throw new Error("404");
			},
			fetchStreams: async () => ({}),
			fetchLaps: async () => [],
		};
		expect(
			stravaActivityToPayload("user-1", 999, "tok", fetcher),
		).rejects.toThrow("404");
	});

	it("handles missing streams gracefully (empty object)", async () => {
		const fetcher = {
			fetchActivity: async () => makeStravaActivity(),
			fetchStreams: async () => ({}),
			fetchLaps: async () => [],
		};
		const result = await stravaActivityToPayload("user-1", 123, "tok", fetcher);
		expect("payload" in result).toBe(true);
		if (!("payload" in result)) return;
		expect(result.payload.records).toEqual([]);
	});
});

// ─── Wahoo adapter ────────────────────────────────────────────────────────────

describe("wahooWorkoutToPayload", () => {
	function makeWahooSummary(): WahooWorkoutSummary {
		return {
			id: 42,
			name: "Indoor Ride",
			ascent_accum: "0",
			cadence_avg: "80",
			calories_accum: "120",
			distance_accum: "0",
			duration_active_accum: "1800",
			duration_paused_accum: "0",
			duration_total_accum: "1800",
			heart_rate_avg: "150",
			power_bike_np_last: "210",
			power_bike_tss_last: "50",
			power_avg: "200",
			speed_avg: "25",
			work_accum: "360000",
			file: { url: "https://cdn.wahoo.example/42.fit" },
			created_at: "2025-01-01T08:00:00Z",
			updated_at: "2025-01-01T08:30:00Z",
		};
	}

	function makeWorkout(overrides: Partial<WahooWorkout> = {}): WahooWorkout {
		return {
			id: 42,
			starts: "2025-01-01T08:00:00Z",
			minutes: 30,
			name: "Indoor Ride",
			plan_id: null,
			plan_ids: [],
			route_id: null,
			workout_token: "tok",
			workout_type_id: 15, // BIKING_ROAD
			workout_summary: makeWahooSummary(),
			created_at: "2025-01-01T08:00:00Z",
			updated_at: "2025-01-01T08:30:00Z",
			...overrides,
		};
	}

	// The adapter's FIT-parsing seam accepts a canned ParsedActivity, so tests
	// don't need a real FIT file. The downloader still returns an ArrayBuffer
	// (the parser is what interprets it), so we return an empty buffer — the
	// fake parser ignores it.
	const noopDownloader = { downloadFit: async () => new ArrayBuffer(0) };

	it("returns { skipped: 'not-biking' } for a non-biking workout", async () => {
		const result = await wahooWorkoutToPayload(
			"user-1",
			makeWorkout({ workout_type_id: 1, workout_type_family_id: undefined }),
			{ downloader: noopDownloader },
		);
		expect(result).toEqual({ skipped: "not-biking" });
	});

	it("returns { skipped: 'pending' } when no FIT url is present", async () => {
		const result = await wahooWorkoutToPayload(
			"user-1",
			makeWorkout({
				workout_summary: { ...makeWahooSummary(), file: { url: null } },
			}),
			{ downloader: noopDownloader },
		);
		expect(result).toEqual({ skipped: "pending" });
	});

	it("returns { skipped: 'pending' } when workout_summary is null", async () => {
		const result = await wahooWorkoutToPayload(
			"user-1",
			makeWorkout({ workout_summary: null }),
			{ downloader: noopDownloader },
		);
		expect(result).toEqual({ skipped: "pending" });
	});

	it("transforms a biking workout with a FIT url into a normalized ImportPayload", async () => {
		// Canned ParsedActivity returned by the fake parser.
		const baseDate = new Date(Date.UTC(2025, 0, 1, 8, 0, 0));
		const parsed = {
			records: [
				{
					timestamp: baseDate,
					elapsedSeconds: 0,
					power: 200,
					heartRate: 140,
					cadence: 80,
					speed: 25,
					gradient: 0,
					lat: null,
					lng: null,
				},
				{
					timestamp: new Date(baseDate.getTime() + 1000),
					elapsedSeconds: 1,
					power: 210,
					heartRate: 145,
					cadence: 82,
					speed: 26,
					gradient: 1,
					lat: null,
					lng: null,
				},
			],
			summary: makeSummary("2025-01-01"),
			laps: makeLaps(),
		};

		const fakeParser = { parse: () => parsed };

		const result = await wahooWorkoutToPayload("user-1", makeWorkout(), {
			downloader: noopDownloader,
			parser: fakeParser,
		});

		expect("payload" in result).toBe(true);
		if (!("payload" in result)) return;

		const { payload } = result;
		expect(payload.source).toBe("wahoo");
		expect(payload.sourceActivityId).toBe("42");
		expect(payload.userId).toBe("user-1");
		// ActivityRecord Date timestamps were converted to ISO strings.
		expect(payload.records).toHaveLength(2);
		expect(payload.records[0].timestamp).toBe(baseDate.toISOString());
		expect(payload.records[0].power).toBe(200);
		expect(payload.records[1].timestamp).toBe(
			new Date(baseDate.getTime() + 1000).toISOString(),
		);
		expect(payload.records[1].power).toBe(210);
		expect(payload.summary).toEqual(parsed.summary);
		expect(payload.laps).toEqual(parsed.laps);
	});

	it("propagates downloader errors", async () => {
		const failingDownloader = {
			downloadFit: async () => {
				throw new Error("503");
			},
		};
		expect(
			wahooWorkoutToPayload("user-1", makeWorkout(), {
				downloader: failingDownloader,
			}),
		).rejects.toThrow("503");
	});
});

// ─── Wahoo biking filter (pure, no I/O) ───────────────────────────────────────

describe("isBikingWorkout", () => {
	function workout(
		typeId: number,
		familyId?: number,
	): Pick<WahooWorkout, "workout_type_id" | "workout_type_family_id"> {
		return { workout_type_id: typeId, workout_type_family_id: familyId };
	}

	it("returns true when workout_type_family_id is BIKING (0)", () => {
		expect(isBikingWorkout(workout(99, 0))).toBe(true);
	});

	it("returns false when workout_type_family_id is non-BIKING", () => {
		expect(isBikingWorkout(workout(99, 1))).toBe(false);
	});

	it("falls back to BIKING_WORKOUT_TYPE_IDS when family id is absent", () => {
		for (const id of BIKING_WORKOUT_TYPE_IDS) {
			expect(isBikingWorkout(workout(id, undefined))).toBe(true);
		}
	});

	it("returns false for an unknown type id with no family", () => {
		expect(isBikingWorkout(workout(999, undefined))).toBe(false);
	});

	it("prefers family id over type id (family wins even if type id is not in the set)", () => {
		// family id 0 = biking; type id 999 is not in the set, but family wins.
		expect(isBikingWorkout(workout(999, 0))).toBe(true);
		// family id 1 = not biking; type id 15 IS in the set, but family wins.
		expect(isBikingWorkout(workout(15, 1))).toBe(false);
	});

	it("BIKING_WORKOUT_TYPE_FAMILY_ID is 0", () => {
		expect(BIKING_WORKOUT_TYPE_FAMILY_ID).toBe(0);
	});
});

// ─── Strava build* helpers (pure) ─────────────────────────────────────────────

describe("buildRecords", () => {
	it("maps stream indices to StoredRecords with ISO timestamps", () => {
		const startDate = new Date(Date.UTC(2025, 0, 1, 8, 0, 0));
		const streams: StravaStreams = {
			time: { type: "time", data: [0, 1, 2] },
			watts: { type: "watts", data: [100, 200, 300] },
			heartrate: { type: "heartrate", data: [120, 130, 140] },
			cadence: { type: "cadence", data: [70, 75, 80] },
			velocity_smooth: { type: "velocity_smooth", data: [5, 6, 7] },
			grade_smooth: { type: "grade_smooth", data: [0, 1, -1] },
			latlng: {
				type: "latlng",
				data: [
					[52, 13],
					[52.1, 13.1],
					[52.2, 13.2],
				],
			},
		};

		const records = buildRecords(startDate, streams);

		expect(records).toHaveLength(3);
		expect(records[0]).toEqual({
			timestamp: new Date(Date.UTC(2025, 0, 1, 8, 0, 0)).toISOString(),
			elapsedSeconds: 0,
			power: 100,
			heartRate: 120,
			cadence: 70,
			speed: 18, // 5 m/s * 3.6 = 18 km/h, rounded to 0.1
			gradient: 0,
			lat: 52,
			lng: 13,
		});
		expect(records[1].speed).toBe(21.6); // 6 * 3.6
		expect(records[2].lat).toBe(52.2);
	});

	it("handles missing streams (all-null fields except time)", () => {
		const records = buildRecords(new Date("2025-01-01T00:00:00Z"), {
			time: { type: "time", data: [0, 1] },
		});
		expect(records).toHaveLength(2);
		expect(records[0].power).toBeNull();
		expect(records[0].heartRate).toBeNull();
		expect(records[0].lat).toBeNull();
	});

	it("returns [] for empty time stream", () => {
		expect(buildRecords(new Date(), {})).toEqual([]);
	});
});

describe("buildSummary", () => {
	it("computes avg/max from non-zero records", () => {
		const activity: StravaActivity = {
			id: 1,
			name: "Ride",
			type: "Ride",
			sport_type: "Ride",
			start_date: "2025-03-15T08:00:00Z",
			moving_time: 600,
			elapsed_time: 610,
			distance: 10000,
			location_city: null,
			location_state: null,
			location_country: null,
		};
		const records: StoredRecord[] = [
			{ ...makePayload().records[0], power: 0, heartRate: 0, cadence: 0 },
			{
				...makePayload().records[0],
				power: 200,
				heartRate: 150,
				cadence: 80,
				elapsedSeconds: 1,
			},
			{
				...makePayload().records[0],
				power: 400,
				heartRate: 170,
				cadence: 90,
				elapsedSeconds: 2,
			},
		];
		const summary = buildSummary(activity, records);

		expect(summary.date).toBe("2025-03-15");
		expect(summary.totalTimerTime).toBe(600);
		expect(summary.totalDistanceKm).toBe(10);
		expect(summary.avgPower).toBe(300); // mean of [200, 400]
		expect(summary.maxPower).toBe(400);
		expect(summary.avgHeartRate).toBe(160);
		expect(summary.maxHeartRate).toBe(170);
		expect(summary.avgCadence).toBe(85);
		expect(summary.totalWork).toBe(600 * 0 + 200 * 1 + 400 * 1); // 600 J
	});

	it("returns null averages when all values are zero or null", () => {
		const activity: StravaActivity = {
			id: 1,
			name: "Ride",
			type: "Ride",
			sport_type: "Ride",
			start_date: "2025-03-15T08:00:00Z",
			moving_time: 600,
			elapsed_time: 610,
			distance: undefined,
		};
		const records: StoredRecord[] = [
			{ ...makePayload().records[0], power: 0, heartRate: 0, cadence: 0 },
		];
		const summary = buildSummary(activity, records);
		expect(summary.avgPower).toBeNull();
		expect(summary.avgHeartRate).toBeNull();
		expect(summary.avgCadence).toBeNull();
		expect(summary.maxPower).toBeNull();
		expect(summary.totalDistanceKm).toBeNull();
	});
});

describe("buildLaps", () => {
	it("converts stream indices to elapsed seconds via the time stream", () => {
		const timeArr = [0, 10, 20, 30, 40];
		const laps = buildLaps(
			[
				{ start_index: 0, end_index: 2, average_watts: 200 },
				{ start_index: 3, end_index: 4, average_watts: 220 },
			],
			timeArr,
		);
		expect(laps).toEqual([
			{
				startSeconds: 0,
				endSeconds: 20,
				avgPower: 200,
				avgHeartRate: null,
				avgCadence: null,
			},
			{
				startSeconds: 30,
				endSeconds: 40,
				avgPower: 220,
				avgHeartRate: null,
				avgCadence: null,
			},
		]);
	});

	it("clamps end_index past the time array length", () => {
		const laps = buildLaps([{ start_index: 0, end_index: 99 }], [0, 10]);
		expect(laps[0].endSeconds).toBe(10);
	});

	it("falls back to the raw index when time array is empty", () => {
		const laps = buildLaps([{ start_index: 5, end_index: 10 }], []);
		expect(laps[0].startSeconds).toBe(5);
		expect(laps[0].endSeconds).toBe(10);
	});
});
