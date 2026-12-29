import "./testAppDb.js";
import { afterAll, beforeEach, describe, expect, it } from "bun:test";
import type { IntervalsIcuEvent } from "./intervalsIcuClient.js";

const { db } = await import("../db.js");
const { getIgpsportStatus, listDueIgpsportUsers } = await import(
	"./igpsportConnection.js"
);
const { saveIntervalsIcuConnection } = await import(
	"./intervalsIcuConnection.js"
);
const {
	connectIgpsport,
	disconnectIgpsport,
	runIgpsportMirrorTick,
	syncIgpsport,
} = await import("./igpsportMirror.js");

const USER = "u";
const NOW = new Date("2026-12-29T10:00:00Z");

// ─── Fake intervals.icu and iGPSPORT ──────────────────────────────────────────

let calendar: IntervalsIcuEvent[];
let library: Map<number, { title: string }>;
let nextId: number;
let password: string;
let logins: number;
let listBroken: boolean;
let uploadBroken: string | null;
let icuQuery: URLSearchParams;

const ok = (data: unknown) => Response.json({ code: 0, message: "", data });
const refuse = (message: string) =>
	Response.json({ code: 1, message, data: null });

async function fakeFetch(input: string, init: RequestInit): Promise<Response> {
	const url = new URL(input);
	const body = init.body ? JSON.parse(String(init.body)) : null;
	if (url.hostname === "intervals.icu") {
		icuQuery = url.searchParams;
		const oldest = url.searchParams.get("oldest") ?? "";
		const newest = url.searchParams.get("newest") ?? "";
		return Response.json(
			calendar.filter((e) => {
				const date = (e.start_date_local ?? "").slice(0, 10);
				return date >= oldest && date <= newest;
			}),
		);
	}
	if (url.pathname.endsWith("/account/login")) {
		logins += 1;
		return body.password === password
			? ok({ access_token: "token" })
			: refuse("wrong password");
	}
	expect(new Headers(init.headers).get("Authorization")).toBe("Bearer token");
	if (url.pathname.endsWith("/CustomWorkout")) {
		if (listBroken) return refuse("busy");
		const page = Number(url.searchParams.get("PageIndex"));
		const size = Number(url.searchParams.get("PageSize"));
		const items = [...library.keys()].map((workoutId) => ({ workoutId }));
		return ok({ items: items.slice((page - 1) * size, page * size) });
	}
	if (url.pathname.endsWith("/EditCustomWorkOut")) {
		if (uploadBroken && body.data.title.includes(uploadBroken)) {
			return refuse("no");
		}
		const id = body.data.id ? Number(body.data.id) : nextId++;
		library.set(id, { title: body.data.title });
		return ok({ workoutId: id });
	}
	if (url.pathname.endsWith("/CustomWorkOutDel")) {
		library.delete(body.id);
		return ok(true);
	}
	throw new Error(`Unexpected request: ${input}`);
}

const realFetch = globalThis.fetch;
globalThis.fetch = fakeFetch as unknown as typeof fetch;
afterAll(() => {
	globalThis.fetch = realFetch;
});

const ride = (id: number, date: string, name: string): IntervalsIcuEvent => ({
	id,
	name,
	category: "WORKOUT",
	type: "Ride",
	start_date_local: `${date}T17:00:00`,
	workout_doc: {
		steps: [{ duration: 600, power: { value: 60, units: "%ftp" } }],
	},
});
const titles = () => [...library.values()].map((w) => w.title).sort();
const full = () => syncIgpsport(USER, { full: true, now: NOW });

beforeEach(async () => {
	for (const table of [
		"igpsport_connections",
		"igpsport_workouts",
		"intervals_icu_connections",
	]) {
		db.exec(`DELETE FROM ${table}`);
	}
	calendar = [
		ride(1, "2026-12-29", "Tempo"),
		ride(2, "2027-01-04", "Long"),
		ride(3, "2027-01-05", "Beyond the week"),
	];
	library = new Map([[7, { title: "Athlete's own" }]]);
	nextId = 100;
	password = "pw";
	logins = 0;
	listBroken = false;
	uploadBroken = null;
	saveIntervalsIcuConnection(USER, {
		apiKey: "key",
		athleteId: "i1",
		athleteName: null,
	});
	await connectIgpsport(USER, "me@example.com", "pw");
});

describe("iGPSPORT mirror", () => {
	it("uploads the coming week once and leaves other workouts alone", async () => {
		expect(await full()).toMatchObject({ created: 2, errors: [] });
		expect(titles()).toEqual(["04 Jan Long", "29 Dec Tempo", "Athlete's own"]);
		expect(icuQuery.get("resolve")).toBe("true");
		expect(await full()).toMatchObject({ created: 0, unchanged: 2 });
		expect(library.size).toBe(3);
	});

	it("updates edited workouts in place and removes cancelled ones", async () => {
		await full();
		calendar = [ride(1, "2026-12-30", "Tempo")];
		expect(await full()).toMatchObject({ created: 0, updated: 1, removed: 1 });
		expect(library.get(100)?.title).toBe("30 Dec Tempo");
		expect(titles()).toEqual(["30 Dec Tempo", "Athlete's own"]);
	});

	it("removes a workout once its day has passed", async () => {
		await full();
		await runIgpsportMirrorTick(new Date("2026-12-30T10:00:00Z"));
		expect(titles()).toEqual([
			"04 Jan Long",
			"05 Jan Beyond the week",
			"Athlete's own",
		]);
	});

	it("does not contact iGPSPORT when the plan is unchanged", async () => {
		await full();
		const before = logins;
		await runIgpsportMirrorTick(NOW);
		expect(logins).toBe(before);
	});

	it("restores a workout deleted on iGPSPORT on a full pass", async () => {
		await full();
		library.delete(100);
		expect(await full()).toMatchObject({ created: 1, unchanged: 1 });
	});

	it("does not upload twins when two passes overlap", async () => {
		await Promise.all([full(), full()]);
		expect(library.size).toBe(3);
	});

	it("reports unsupported rides and ignores other sports and categories", async () => {
		calendar = [
			{ ...ride(1, "2026-12-30", "Prose only"), workout_doc: null },
			{ ...ride(2, "2026-12-30", "Run"), type: "Run" },
			{ ...ride(3, "2026-12-30", "Race"), category: "RACE_A" },
		];
		expect(await full()).toMatchObject({
			created: 0,
			unsupported: ["Prose only"],
		});
		expect(library.size).toBe(1);
	});

	it("writes nothing when the library cannot be listed", async () => {
		listBroken = true;
		await expect(full()).rejects.toThrow("busy");
		expect(library.size).toBe(1);
	});

	it("keeps going past one failed upload and retries it later", async () => {
		uploadBroken = "Tempo";
		const result = await full();
		expect(result.created).toBe(1);
		expect(result.errors).toHaveLength(1);
		expect(getIgpsportStatus(USER).lastError).toContain("Tempo");
		expect(listDueIgpsportUsers(NOW.getTime())).toEqual([]);

		uploadBroken = null;
		await runIgpsportMirrorTick(new Date(NOW.getTime() + 5 * 60_000));
		expect(library.size).toBe(3);
		expect(getIgpsportStatus(USER).lastError).toBeNull();
	});

	it("stops polling once the sign-in is rejected", async () => {
		password = "changed";
		await expect(full()).rejects.toThrow("wrong password");
		expect(getIgpsportStatus(USER).credentialsValid).toBe(false);
		expect(listDueIgpsportUsers(Number.MAX_SAFE_INTEGER)).toEqual([]);
	});

	it("does not store a sign-in that fails", async () => {
		await disconnectIgpsport(USER);
		await expect(
			connectIgpsport(USER, "me@example.com", "nope"),
		).rejects.toThrow("wrong password");
		expect(getIgpsportStatus(USER).connected).toBe(false);
	});

	it("leaves workouts in place on disconnect and adopts them on reconnect", async () => {
		await full();
		await disconnectIgpsport(USER);
		expect(library.size).toBe(3);
		await connectIgpsport(USER, "me@example.com", "pw");
		expect(await full()).toMatchObject({ created: 0, unchanged: 2 });
	});

	it("starts over in another account", async () => {
		await full();
		await connectIgpsport(USER, "other@example.com", "pw");
		library = new Map([[100, { title: "Someone else's" }]]);
		expect(await full()).toMatchObject({ created: 2, updated: 0 });
		expect(library.get(100)?.title).toBe("Someone else's");
	});
});
