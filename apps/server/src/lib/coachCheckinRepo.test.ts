import { describe, expect, it } from "bun:test";
import { createTestDb } from "./testDb.js";
import {
	createCoachCheckinRepo,
	encodeCheckinCursor,
} from "./coachCheckinRepo.js";

function setup() {
	const db = createTestDb();
	const repo = createCoachCheckinRepo(db);
	return { db, repo };
}

function add(
	repo: ReturnType<typeof createCoachCheckinRepo>,
	overrides: Partial<Parameters<typeof repo.insert>[0]> = {},
) {
	return repo.insert({
		id: overrides.id ?? crypto.randomUUID(),
		userId: overrides.userId ?? "u1",
		triggerId: overrides.triggerId ?? crypto.randomUUID(),
		kind: overrides.kind ?? "ride_debrief",
		title: overrides.title ?? "Ride debrief",
		body: overrides.body ?? "Body",
		toolCalls: [],
		subject: overrides.subject ?? { type: "ride", rideKey: "strava:1" },
		status: overrides.status ?? "unread",
		pushStatus: overrides.pushStatus ?? "none",
		createdAt: overrides.createdAt ?? "2026-12-16T09:00:00.000Z",
	});
}

describe("coachCheckinRepo", () => {
	it("lists newest first with kind, subject and cursor filters, scoped by user", () => {
		const { repo } = setup();
		const a = add(repo, {
			id: "a",
			createdAt: "2026-12-16T08:00:00.000Z",
			subject: { type: "ride", rideKey: "strava:1" },
		});
		const b = add(repo, {
			id: "b",
			createdAt: "2026-12-16T09:00:00.000Z",
			kind: "readiness",
			subject: { type: "date", date: "2026-12-16" },
		});
		const c = add(repo, {
			id: "c",
			createdAt: "2026-12-16T10:00:00.000Z",
			subject: { type: "ride", rideKey: "strava:1" },
		});
		add(repo, { id: "other", userId: "u2" });

		expect(repo.list("u1").items.map((i) => i.id)).toEqual(["c", "b", "a"]);
		expect(
			repo.list("u1", { kind: "readiness" }).items.map((i) => i.id),
		).toEqual(["b"]);
		expect(
			repo.list("u1", { rideKey: "strava:1" }).items.map((i) => i.id),
		).toEqual(["c", "a"]);
		expect(
			repo.list("u1", { date: "2026-12-16" }).items.map((i) => i.id),
		).toEqual(["b"]);

		const page1 = repo.list("u1", { limit: 2 });
		expect(page1.items.map((i) => i.id)).toEqual(["c", "b"]);
		expect(page1.nextCursor).toBe(encodeCheckinCursor(b.createdAt, b.id));
		const page2 = repo.list("u1", {
			limit: 2,
			before: page1.nextCursor,
		});
		expect(page2.items.map((i) => i.id)).toEqual(["a"]);
		expect(page2.nextCursor).toBeNull();
		expect(a.id).toBe("a");
	});

	it("marks read, dismissed and all-read with unread counts and user scoping", () => {
		const { repo } = setup();
		const a = add(repo, { id: "a" });
		add(repo, { id: "b" });
		add(repo, { id: "other", userId: "u2" });
		expect(repo.unreadCount("u1")).toBe(2);
		expect(repo.markRead("u2", "a")).toBeNull();
		expect(repo.markRead("u1", "a")?.status).toBe("read");
		expect(repo.unreadCount("u1")).toBe(1);
		expect(repo.markDismissed("u1", "b")?.status).toBe("dismissed");
		expect(repo.unreadCount("u1")).toBe(0);

		add(repo, { id: "c" });
		add(repo, { id: "d" });
		expect(repo.markAllRead("u1")).toBe(2);
		expect(repo.unreadCount("u1")).toBe(0);
		expect(repo.getById("u1", a.id)?.status).toBe("read");
	});

	it("claims pending pushes atomically and records sent/skipped/error states", () => {
		const { repo } = setup();
		add(repo, { id: "a", pushStatus: "pending" });
		add(repo, { id: "b", pushStatus: "pending" });
		add(repo, { id: "c", pushStatus: "pending" });

		expect(repo.listPendingPush("u1").map((c) => c.id)).toEqual([
			"a",
			"b",
			"c",
		]);
		expect(repo.claimPendingPush("u1", ["a", "b"])).toEqual(["a", "b"]);
		expect(repo.claimPendingPush("u1", ["a", "b"])).toEqual([]);
		expect(
			repo.markPushSent("u1", ["a", "b"], "2026-12-16T09:00:00.000Z"),
		).toBe(2);
		expect(repo.getById("u1", "a")?.pushStatus).toBe("sent");
		expect(repo.getById("u1", "a")?.pushedAt).toBe("2026-12-16T09:00:00.000Z");

		expect(repo.markPushSkipped("u1", ["c"], "daily_cap")).toBe(1);
		expect(repo.getById("u1", "c")?.pushStatus).toBe("skipped");
		expect(repo.getById("u1", "c")?.pushError).toBe("daily_cap");

		add(repo, { id: "d", pushStatus: "pending" });
		repo.claimPendingPush("u1", ["d"]);
		expect(repo.markPushError("u1", ["d"], "ntfy down")).toBe(1);
		expect(repo.getById("u1", "d")?.pushStatus).toBe("error");

		add(repo, { id: "e", pushStatus: "pending" });
		repo.claimPendingPush("u1", ["e"]);
		expect(repo.recoverSendingPushes()).toBe(1);
		expect(repo.getById("u1", "e")?.pushStatus).toBe("error");
	});

	it("counts sent pushes in a UTC window and prunes old dismissed rows", () => {
		const { repo } = setup();
		add(repo, {
			id: "a",
			pushStatus: "sent",
			status: "read",
			createdAt: "2026-12-16T09:00:00.000Z",
		});
		const sent = repo.getById("u1", "a");
		expect(sent).not.toBeNull();
		repo.markPushSent("u1", ["a"], "2026-12-16T09:05:00.000Z");
		// markPushSent only transitions from sending; insert via direct claim path.
		const { db } = setup();
		const repo2 = createCoachCheckinRepo(db);
		add(repo2, { id: "a", pushStatus: "pending" });
		repo2.claimPendingPush("u1", ["a"]);
		repo2.markPushSent("u1", ["a"], "2026-12-16T09:05:00.000Z");
		expect(
			repo2.countPushedBetween(
				"u1",
				"2026-12-16T00:00:00.000Z",
				"2026-12-17T00:00:00.000Z",
			),
		).toBe(1);
		expect(
			repo2.countPushedBetween(
				"u1",
				"2026-12-17T00:00:00.000Z",
				"2026-12-18T00:00:00.000Z",
			),
		).toBe(0);

		add(repo2, {
			id: "old-dismissed",
			status: "dismissed",
			createdAt: "2026-01-01T00:00:00.000Z",
		});
		add(repo2, {
			id: "old-unread",
			status: "unread",
			createdAt: "2026-01-01T00:00:00.000Z",
		});
		repo2.insert({
			id: "old-sent",
			userId: "u1",
			triggerId: "trigger-x",
			kind: "ride_debrief",
			title: "t",
			body: "b",
			subject: { type: "ride", rideKey: "strava:1" },
			status: "read",
			createdAt: "2026-01-01T00:00:00.000Z",
		});
		db.prepare(
			`INSERT INTO coach_triggers
			 (id, user_id, kind, dedupe_key, payload, status, created_at)
			 VALUES ('t-old', 'u1', 'ride_debrief', 'k', '{}', 'done', '2026-01-01T00:00:00.000Z')`,
		).run();
		const pruned = repo2.pruneRetention("2026-02-01T00:00:00.000Z");
		expect(pruned.checkins).toBe(1);
		expect(pruned.triggers).toBe(1);
		expect(repo2.getById("u1", "old-dismissed")).toBeNull();
		expect(repo2.getById("u1", "old-unread")).not.toBeNull();
	});
});
