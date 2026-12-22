import { describe, expect, it } from "bun:test";
import { createTestDb } from "../lib/testDb.js";
import { createCoachCheckinRepo } from "../lib/coachCheckinRepo.js";
import { createCoachRoutes } from "./coach.js";

function setup() {
	const db = createTestDb();
	const checkinRepo = createCoachCheckinRepo(db);
	const app = createCoachRoutes({
		checkinRepo,
		getTimezone: () => "Europe/Zurich",
		resolveActivityIdsByRideKeys: async (_userId, rideKeys) =>
			new Map(
				rideKeys
					.filter((rideKey) => rideKey === "strava:1")
					.map((rideKey) => [rideKey, "act-current"]),
			),
		resolveRideKeyForActivity: async (_userId, activityId) =>
			activityId === "act-current" ? "strava:1" : null,
	});
	const headers = {
		"x-authentik-username": "u1",
		"content-type": "application/json",
	};
	const add = (
		id: string,
		overrides: Partial<Parameters<typeof checkinRepo.insert>[0]> = {},
	) =>
		checkinRepo.insert({
			id,
			userId: overrides.userId ?? "u1",
			triggerId: overrides.triggerId ?? `t-${id}`,
			kind: overrides.kind ?? "ride_debrief",
			title: overrides.title ?? `Title ${id}`,
			body: overrides.body ?? "Body",
			subject: overrides.subject ?? { type: "ride", rideKey: "strava:1" },
			createdAt: overrides.createdAt ?? "2026-12-16T08:00:00.000Z",
			...overrides,
		});
	return { app, checkinRepo, headers, add };
}

describe("coach routes", () => {
	it("requires authentication", async () => {
		const { app } = setup();
		const res = await app.request("/checkins");
		expect(res.status).toBe(401);
	});

	it("serves unread-count before the parameterized :id route", async () => {
		const { app, add, headers } = setup();
		add("a");
		add("b");
		const res = await app.request("/checkins/unread-count", { headers });
		expect(res.status).toBe(200);
		expect(await res.json()).toEqual({ unreadCount: 2 });
	});

	it("lists check-ins with resolved activity action, localDate, filters and cursor", async () => {
		const { app, add, headers } = setup();
		add("a", { createdAt: "2026-12-16T08:00:00.000Z" });
		add("b", {
			createdAt: "2026-12-16T09:00:00.000Z",
			kind: "readiness",
			subject: { type: "date", date: "2026-12-16" },
		});
		add("other", { userId: "u2" });

		const res = await app.request("/checkins?limit=1", { headers });
		expect(res.status).toBe(200);
		const body = (await res.json()) as {
			checkins: Array<{
				id: string;
				localDate: string;
				activityId: string | null;
				action: { label: string; to: string } | null;
			}>;
			unreadCount: number;
			timezone: string;
		};
		expect(body.timezone).toBe("Europe/Zurich");
		expect(body.unreadCount).toBe(2);
		expect(body.checkins).toHaveLength(1);
		expect(body.checkins[0]?.id).toBe("b");

		const page2 = await app.request(
			"/checkins?limit=1&before=2026-12-16T09:00:00.000Z%7Cb",
			{
				headers,
			},
		);
		const body2 = (await page2.json()) as typeof body;
		expect(body2.checkins.map((c) => c.id)).toEqual(["a"]);
		expect(body2.checkins[0]?.activityId).toBe("act-current");
		expect(body2.checkins[0]?.action).toEqual({
			label: "Open activity",
			to: "/activity/act-current",
		});
		expect(body2.checkins[0]?.localDate).toBe("2026-12-16");

		const byActivity = await app.request(
			"/checkins?activityId=act-current&kind=ride_debrief",
			{ headers },
		);
		const body3 = (await byActivity.json()) as typeof body;
		expect(body3.checkins.map((c) => c.id)).toEqual(["a"]);

		const byDate = await app.request("/checkins?date=2026-12-16", {
			headers,
		});
		const body4 = (await byDate.json()) as typeof body;
		expect(body4.checkins.map((c) => c.id)).toEqual(["b"]);
	});

	it("gets, reads, dismisses and read-alls scoped to the current user", async () => {
		const { app, add, headers } = setup();
		add("a");
		add("b");
		const otherHeaders = {
			"x-authentik-username": "u2",
			"content-type": "application/json",
		};
		expect(
			(await app.request("/checkins/a", { headers: otherHeaders })).status,
		).toBe(404);

		const getRes = await app.request("/checkins/a", { headers });
		expect(getRes.status).toBe(200);
		expect(((await getRes.json()) as { id: string }).id).toBe("a");

		const readRes = await app.request("/checkins/a/read", {
			method: "POST",
			headers,
		});
		expect(readRes.status).toBe(200);
		expect(
			((await readRes.json()) as { checkin: { status: string } }).checkin
				.status,
		).toBe("read");

		const dismissRes = await app.request("/checkins/b/dismiss", {
			method: "POST",
			headers,
		});
		expect(dismissRes.status).toBe(200);
		expect(
			((await dismissRes.json()) as { checkin: { status: string } }).checkin
				.status,
		).toBe("dismissed");

		add("c");
		const readAll = await app.request("/checkins/read-all", {
			method: "POST",
			headers,
		});
		expect(readAll.status).toBe(200);
		expect(await readAll.json()).toEqual({ ok: true, updated: 1 });

		expect(
			(await app.request("/checkins/missing/read", { method: "POST", headers }))
				.status,
		).toBe(404);
	});
});
