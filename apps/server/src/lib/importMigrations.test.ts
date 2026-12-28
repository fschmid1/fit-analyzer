import "./testAppDb.js";
import { Database } from "bun:sqlite";
import { expect, it } from "bun:test";

// A database from before ride references and recorded spans, migrated by db.ts.
const RECORDS = JSON.stringify([
	{ timestamp: "2026-07-15T06:00:00.000Z", elapsedSeconds: 0 },
	{ timestamp: "2026-07-15T07:00:00.000Z", elapsedSeconds: 3600 },
]);
const legacy = new Database(process.env.DB_PATH);
legacy.exec(`
	CREATE TABLE activities (
		id TEXT PRIMARY KEY, date TEXT NOT NULL, summary TEXT NOT NULL,
		records TEXT NOT NULL, laps TEXT NOT NULL, user_id TEXT NOT NULL,
		created_at TEXT NOT NULL DEFAULT (datetime('now')),
		strava_activity_id TEXT, wahoo_activity_id TEXT
	);
	INSERT INTO activities VALUES ('ride', '2026-07-15',
		'{"date":"2026-07-15","totalTimerTime":3600}', '${RECORDS}', '[]', 'u',
		'then', '111', '333');
	CREATE TABLE activity_tombstones (
		user_id TEXT NOT NULL, source TEXT NOT NULL,
		source_activity_id TEXT NOT NULL,
		deleted_at TEXT NOT NULL DEFAULT (datetime('now')),
		PRIMARY KEY (user_id, source, source_activity_id)
	);
	INSERT INTO activity_tombstones VALUES ('u', 'strava', 'old', 'then');
`);
legacy.close();

const { db } = await import("../db.js");
const { deleteActivity, isActivityDeleted } = await import(
	"./activityTombstones.js"
);

it("names the original source of a legacy ride whose Strava id was linked later", () => {
	expect(db.prepare("SELECT ride_ref FROM activities").get()).toEqual({
		ride_ref: "wahoo:333",
	});
});

it("adds the recorded span to an existing tombstone table", () => {
	expect(isActivityDeleted(db, "strava", "old", "u")).toBe(true);
	expect(deleteActivity(db, "u", "ride")).toBe(true);
	expect(
		db
			.prepare(
				`SELECT source, started_at, ended_at, duration
				   FROM activity_tombstones WHERE started_at IS NOT NULL
				  ORDER BY source`,
			)
			.all(),
	).toEqual(
		["strava", "wahoo"].map((source) => ({
			source,
			started_at: "2026-07-15T06:00:00.000Z",
			ended_at: "2026-07-15T07:00:00.000Z",
			duration: 3600,
		})),
	);
});
