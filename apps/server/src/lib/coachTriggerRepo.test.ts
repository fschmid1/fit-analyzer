import { describe, expect, it } from "bun:test";
import { createTestDb } from "./testDb.js";
import { createCoachTriggerRepo } from "./coachTriggerRepo.js";
import { createCoachCheckinRepo } from "./coachCheckinRepo.js";

function setup() {
	const db = createTestDb();
	const triggers = createCoachTriggerRepo(db);
	const checkins = createCoachCheckinRepo(db);
	return { db, triggers, checkins };
}

describe("coachTriggerRepo", () => {
	it("dedupes by key and re-arms retryably skipped readiness triggers", () => {
		const { triggers } = setup();
		const first = triggers.insertOrReArm({
			userId: "u1",
			kind: "readiness",
			dedupeKey: "readiness:2026-12-16",
			payload: { date: "2026-12-16" },
		});
		expect(first.inserted).toBe(true);
		const second = triggers.insertOrReArm({
			userId: "u1",
			kind: "readiness",
			dedupeKey: "readiness:2026-12-16",
			payload: { date: "2026-12-16" },
		});
		expect(second.inserted).toBe(false);
		expect(second.trigger.id).toBe(first.trigger.id);

		triggers.markSkipped(first.trigger.id, "no_health");
		const rearmed = triggers.insertOrReArm(
			{
				userId: "u1",
				kind: "readiness",
				dedupeKey: "readiness:2026-12-16",
				payload: { date: "2026-12-16" },
			},
			["no_health", "plan_unavailable"],
		);
		expect(rearmed.rearmed).toBe(true);
		expect(rearmed.trigger.status).toBe("pending");
		expect(rearmed.trigger.outcome).toBeNull();
		expect(rearmed.trigger.attempts).toBe(0);
		expect(triggers.claim(rearmed.trigger.id)?.attempts).toBe(1);

		triggers.markSkipped(first.trigger.id, "no_planned_workout");
		const closed = triggers.insertOrReArm(
			{
				userId: "u1",
				kind: "readiness",
				dedupeKey: "readiness:2026-12-16",
				payload: { date: "2026-12-16" },
			},
			["no_health", "plan_unavailable"],
		);
		expect(closed.rearmed).toBe(false);
		expect(closed.trigger.status).toBe("skipped");
	});

	it("claims due triggers, increments attempts, and requeues interrupted runs", () => {
		const { triggers } = setup();
		const first = triggers.insertOrReArm({
			userId: "u1",
			kind: "ride_debrief",
			dedupeKey: "ride_debrief:strava:1",
			payload: { rideKey: "strava:1" },
			createdAt: "2026-12-16T08:00:00.000Z",
		}).trigger;
		const future = triggers.insertOrReArm({
			userId: "u1",
			kind: "ride_debrief",
			dedupeKey: "ride_debrief:strava:2",
			payload: { rideKey: "strava:2" },
			nextAttemptAt: "2026-12-16T12:00:00.000Z",
			createdAt: "2026-12-16T08:01:00.000Z",
		}).trigger;

		expect(
			triggers.listDue("2026-12-16T09:00:00.000Z").map((t) => t.id),
		).toEqual([first.id]);
		expect(
			triggers.listDue("2026-12-16T12:00:00.000Z").map((t) => t.id),
		).toEqual([first.id, future.id]);

		const claimed = triggers.claim(first.id, "2026-12-16T09:00:00.000Z");
		expect(claimed?.status).toBe("running");
		expect(claimed?.attempts).toBe(1);
		expect(triggers.claim(first.id)).toBeNull();

		expect(triggers.requeueInterrupted()).toBe(1);
		const requeued = triggers.getById(first.id);
		expect(requeued?.status).toBe("pending");
		expect(requeued?.attempts).toBe(1);
	});

	it("enforces the daily model-call cap atomically and resets on a new date", () => {
		const { triggers } = setup();
		for (let i = 0; i < 4; i++) {
			expect(triggers.consumeDailyCap("u1", "2026-12-16", 4)).toBe(true);
		}
		expect(triggers.consumeDailyCap("u1", "2026-12-16", 4)).toBe(false);
		expect(triggers.consumeDailyCap("u1", "2026-12-17", 4)).toBe(true);
		expect(triggers.consumeDailyCap("u2", "2026-12-16", 4)).toBe(true);
	});

	it("completes a trigger with its check-in atomically and keeps push pending in the same transaction", () => {
		const { db, triggers, checkins } = setup();
		const trigger = triggers.insertOrReArm({
			userId: "u1",
			kind: "ride_debrief",
			dedupeKey: "ride_debrief:strava:1",
			payload: { rideKey: "strava:1" },
		}).trigger;
		triggers.claim(trigger.id);
		triggers.completeTriggerWithCheckin({
			id: "c1",
			triggerId: trigger.id,
			userId: "u1",
			kind: "ride_debrief",
			title: "Ride debrief · Threshold",
			body: "Good ride.",
			toolCalls: [],
			subject: { type: "ride", rideKey: "strava:1" },
			pushStatus: "pending",
			createdAt: "2026-12-16T09:00:00.000Z",
		});
		const done = triggers.getById(trigger.id);
		expect(done?.status).toBe("done");
		expect(done?.checkinId).toBe("c1");
		const checkin = checkins.getById("u1", "c1");
		expect(checkin?.pushStatus).toBe("pending");
		expect(checkin?.status).toBe("unread");

		// A crash/duplicate before trigger completion cannot leave a half-written
		// pair: the check-in insert is unique on trigger_id and rolls back.
		const trigger2 = triggers.insertOrReArm({
			userId: "u1",
			kind: "ride_debrief",
			dedupeKey: "ride_debrief:strava:2",
			payload: { rideKey: "strava:2" },
		}).trigger;
		triggers.claim(trigger2.id);
		db.prepare(
			`INSERT INTO coach_checkins
			 (id, user_id, trigger_id, kind, title, body, tool_calls, subject, status, push_status, created_at)
			 VALUES ('dup', 'u1', ?, 'ride_debrief', 't', 'b', '[]', '{}', 'unread', 'none', '2026-12-16T09:00:00.000Z')`,
		).run(trigger2.id);
		expect(() =>
			triggers.completeTriggerWithCheckin({
				id: "c2",
				triggerId: trigger2.id,
				userId: "u1",
				kind: "ride_debrief",
				title: "t",
				body: "b",
				toolCalls: [],
				subject: { type: "ride", rideKey: "strava:2" },
				pushStatus: "none",
				createdAt: "2026-12-16T09:00:00.000Z",
			}),
		).toThrow();
		expect(triggers.getById(trigger2.id)?.status).toBe("running");
	});

	it("inserts missed candidates and advances the watermark in one transaction", () => {
		const { db, triggers } = setup();
		db.prepare(
			"INSERT INTO user_settings (user_id, proactive_missed_check_date) VALUES (?, ?)",
		).run("u1", null);
		const result = triggers.insertMissedCandidatesAndAdvanceWatermark(
			"u1",
			[
				{
					kind: "missed_workout",
					dedupeKey: "missed_workout:k1",
					payload: { date: "2026-12-15", workoutKey: "k1" },
					nextAttemptAt: "2026-12-16T12:00:00.000Z",
				},
				{
					kind: "missed_workout",
					dedupeKey: "missed_workout:k2",
					payload: { date: "2026-12-15", workoutKey: "k2" },
					nextAttemptAt: "2026-12-16T12:00:00.000Z",
				},
			],
			() => {
				db.prepare(
					"UPDATE user_settings SET proactive_missed_check_date = ? WHERE user_id = ?",
				).run("2026-12-15", "u1");
			},
		);
		expect(result.inserted).toBe(2);
		const row = db
			.prepare(
				"SELECT proactive_missed_check_date AS date FROM user_settings WHERE user_id = ?",
			)
			.get("u1") as { date: string };
		expect(row.date).toBe("2026-12-15");
	});
});
