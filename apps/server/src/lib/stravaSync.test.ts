import { afterEach, beforeAll, describe, expect, it, mock } from "bun:test";
import { tmpdir } from "node:os";
import { StravaApiError, defaultStravaFetch } from "./stravaImportAdapter.js";
import type * as StravaSyncModule from "./stravaSync.js";

let sync: typeof StravaSyncModule;

beforeAll(async () => {
	// `db` reads its path at import time.
	process.env.DB_PATH = `${tmpdir()}/strava-sync-test-${crypto.randomUUID()}.db`;
	sync = await import("./stravaSync.js");
});

const realFetch = globalThis.fetch;
afterEach(() => {
	globalThis.fetch = realFetch;
});

function respond(handler: (url: string) => Response) {
	const fetchMock = mock(async (url: string) => handler(url));
	globalThis.fetch = fetchMock as unknown as typeof fetch;
	return fetchMock;
}

const rides = (count: number) =>
	Response.json(
		Array.from({ length: count }, (_, id) => ({
			id,
			type: "Ride",
			sport_type: "Ride",
		})),
	);

describe("defaultStravaFetch", () => {
	it("treats 404 as a ride without streams or laps", async () => {
		respond(() => new Response("", { status: 404 }));
		expect(await defaultStravaFetch.fetchStreams(1, "t")).toEqual({});
		expect(await defaultStravaFetch.fetchLaps(1, "t")).toEqual([]);
	});

	it.each([401, 429, 500])("throws on %d", async (status) => {
		respond(() => new Response("", { status }));
		for (const load of [
			defaultStravaFetch.fetchStreams,
			defaultStravaFetch.fetchLaps,
		]) {
			await expect(load(1, "t")).rejects.toMatchObject({ status });
		}
	});
});

describe("syncStravaRides", () => {
	it("stops at a rate limit and reports partial progress", async () => {
		respond(() => rides(5));
		const attempted: number[] = [];
		const result = await sync.syncStravaRides(
			"u",
			"t",
			undefined,
			async (_u, id) => {
				attempted.push(id);
				if (id === 1) throw new StravaApiError(500, "streams");
				if (id === 3) throw new StravaApiError(429, "streams");
				return id === 0 ? "imported" : "updated";
			},
		);
		expect(result).toEqual({
			imported: 1,
			updated: 1,
			failed: 2,
			rateLimited: true,
		});
		expect(attempted).toEqual([0, 1, 2, 3]);
	});

	it("reports a later page that could not be listed", async () => {
		respond((url) =>
			url.includes("&page=1&") ? rides(100) : new Response("", { status: 429 }),
		);
		expect(await sync.syncStravaRides("u", "t", 1, async () => null)).toEqual({
			imported: 0,
			updated: 0,
			failed: 1,
			rateLimited: true,
		});
	});

	it("throws when nothing can be listed", async () => {
		respond(() => new Response("", { status: 429 }));
		await expect(sync.syncStravaRides("u", "t", 1)).rejects.toMatchObject({
			status: 429,
		});
	});
});

describe("importStravaRideWithRetry", () => {
	it("retries a rate limit but not a permanent error", async () => {
		const sleep = mock(async () => {});
		const limitedOnce = mock(async () => "imported" as const);
		limitedOnce.mockRejectedValueOnce(new StravaApiError(429, "streams"));
		expect(await sync.importStravaRideWithRetry(limitedOnce, sleep)).toBe(
			"imported",
		);
		expect(sleep).toHaveBeenCalledTimes(1);

		const gone = mock(async () => {
			throw new StravaApiError(404, "activity");
		});
		await expect(sync.importStravaRideWithRetry(gone, sleep)).rejects.toThrow();
		expect(gone).toHaveBeenCalledTimes(1);
	});
});

describe("deleting a ride", () => {
	it("keeps the next import from bringing it back", async () => {
		const { db } = await import("../db.js");
		const { activities } = await import("../routes/activities.js");
		db.exec(`
			INSERT INTO activities (id, date, summary, records, laps, user_id, strava_activity_id)
			VALUES ('a1', '2026-01-01', '{}', '[]', '[]', 'u', '42')
		`);
		const headers = { "X-authentik-username": "u" };
		const remove = () =>
			activities.request("/a1", { method: "DELETE", headers });
		expect((await remove()).status).toBe(204);
		expect((await remove()).status).toBe(404);

		const fetchMock = respond(() => new Response("", { status: 500 }));
		expect(await sync.importStravaRide("u", 42, "t")).toBeNull();
		expect(fetchMock).not.toHaveBeenCalled();
	});
});
