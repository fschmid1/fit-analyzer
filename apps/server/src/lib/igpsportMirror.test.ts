import "./testAppDb.js";
import { afterAll, beforeEach, describe, expect, it } from "bun:test";
import { createDecipheriv } from "node:crypto";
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
let library: Map<number, { title: string; totalTime: number }>;
let nextId: number;
let password: string;
let logins: number;
let listBroken: boolean;
let uploadBroken: string | null;
let deleteBroken: boolean;
/** Answers in place of the reply once an upload was stored. */
let loseReply: (() => Response) | null;
let pageCap: number;
/** Answers every sign-in instead of checking the password. */
let signInReply: (() => Response) | null;
let uploads: string[];
let icuQuery: URLSearchParams;

const ok = (data: unknown) => Response.json({ code: 0, message: "", data });
const refuse = (message: string, code = 1, status = 200) =>
	Response.json({ code, message }, { status });

const decryptPassword = (hex: string) => {
	const key = Buffer.from("c6707611ca7d4b9a2918f44292b44135", "hex");
	const decipher = createDecipheriv("aes-128-ecb", key, null);
	return decipher.update(hex, "hex", "utf8") + decipher.final("utf8");
};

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
	if (url.pathname.endsWith("/account/oauth2/tokenForWeb")) {
		logins += 1;
		if (signInReply) return signInReply();
		return decryptPassword(body.password) === password
			? Response.json({
					access_token: "token",
					baseUrl: "https://prod.eu.igpsport.com",
				})
			: refuse("Password error", 1002, 403);
	}
	expect(url.hostname).toBe("prod.eu.igpsport.com");
	expect(new Headers(init.headers).get("Authorization")).toBe("Bearer token");
	if (url.pathname.endsWith("/CustomWorkout")) {
		if (listBroken) return refuse("busy");
		const page = Number(url.searchParams.get("PageIndex"));
		const size = Math.min(pageCap, Number(url.searchParams.get("PageSize")));
		const items = [...library].map(([id, workout]) => ({ id, ...workout }));
		return ok({
			total: items.length,
			items: items.slice((page - 1) * size, page * size),
		});
	}
	if (url.pathname.endsWith("/EditCustomWorkOut")) {
		uploads.push(body.data.title);
		if (uploadBroken && body.data.title.includes(uploadBroken)) {
			return refuse("no");
		}
		const id = body.data.id ? Number(body.data.id) : nextId++;
		const { title, totalTime } = body.data;
		library.set(id, { title, totalTime });
		if (loseReply) return loseReply();
		return ok({ workoutId: id });
	}
	if (url.pathname.endsWith("/CustomWorkOutDel")) {
		if (deleteBroken) return refuse("cannot delete");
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
/** The poll, this many minutes after NOW. */
const poll = (minutes: number) =>
	runIgpsportMirrorTick(new Date(NOW.getTime() + minutes * 60_000));
const timeout = () => {
	throw new DOMException("The operation timed out.", "TimeoutError");
};

beforeEach(async () => {
	for (const table of [
		"igpsport_connections",
		"igpsport_workouts",
		"igpsport_attempts",
		"intervals_icu_connections",
	]) {
		db.exec(`DELETE FROM ${table}`);
	}
	calendar = [
		ride(1, "2026-12-29", "Tempo"),
		ride(2, "2027-01-04", "Long"),
		ride(3, "2027-01-05", "Beyond the week"),
	];
	library = new Map([[7, { title: "Athlete's own", totalTime: 60 }]]);
	nextId = 100;
	password = "pw";
	logins = 0;
	listBroken = false;
	uploadBroken = null;
	deleteBroken = false;
	loseReply = null;
	pageCap = 50;
	signInReply = null;
	uploads = [];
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

		uploadBroken = null;
		await poll(5);
		expect(library.size).toBe(3);
		expect(getIgpsportStatus(USER).lastError).toBeNull();
	});

	it("stops polling once the sign-in is rejected", async () => {
		password = "changed";
		await expect(full()).rejects.toThrow("Password error");
		expect(getIgpsportStatus(USER).credentialsValid).toBe(false);
		expect(listDueIgpsportUsers(Number.MAX_SAFE_INTEGER)).toEqual([]);
	});

	it("does not store a sign-in that fails", async () => {
		await disconnectIgpsport(USER);
		await expect(
			connectIgpsport(USER, "me@example.com", "nope"),
		).rejects.toThrow("Password error");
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
		library = new Map([[100, { title: "Someone else's", totalTime: 60 }]]);
		expect(await full()).toMatchObject({ created: 2, updated: 0 });
		expect(library.get(100)?.title).toBe("Someone else's");
	});

	it("keeps its links when the email is spelled in another case", async () => {
		await full();
		await connectIgpsport(USER, "Me@Example.com", "pw");
		expect(await full()).toMatchObject({ created: 0, unchanged: 2 });
		await disconnectIgpsport(USER);
		await connectIgpsport(USER, "ME@EXAMPLE.COM", "pw");
		expect(await full()).toMatchObject({ created: 0, unchanged: 2 });
		expect(library.size).toBe(3);
	});

	it("finds its workouts behind a server-side page cap", async () => {
		for (let id = 10; id < 55; id++) {
			library.set(id, { title: `Own ${id}`, totalTime: 60 });
		}
		pageCap = 20;
		await full();
		expect(await full()).toMatchObject({ created: 0, unchanged: 2 });
		expect(library.size).toBe(48);
	});

	it("backs off and retries a sign-in that failed for another reason", async () => {
		signInReply = () => refuse("Blocked", 1, 403);
		await expect(full()).rejects.toThrow("Blocked");
		expect(getIgpsportStatus(USER).credentialsValid).toBe(true);
		expect(listDueIgpsportUsers(NOW.getTime())).toEqual([]);

		signInReply = null;
		await poll(5);
		expect(library.size).toBe(3);
	});
});

describe("lost upload replies", () => {
	beforeEach(() => {
		calendar = [ride(1, "2026-12-29", "Tempo")];
	});

	for (const [reason, reply] of [
		["a timeout", timeout],
		["a server error", () => refuse("oops", 1, 500)],
		["a reply that is not JSON", () => new Response("<html>")],
		["a reply without an id", () => ok(null)],
	] as const) {
		it(`adopts the stored workout after ${reason}`, async () => {
			loseReply = reply;
			expect((await full()).errors).toHaveLength(1);
			loseReply = null;
			expect(await full()).toMatchObject({ created: 0, unchanged: 1 });
			expect(titles()).toEqual(["29 Dec Tempo", "Athlete's own"]);
			expect(getIgpsportStatus(USER).lastError).toBeNull();
		});
	}

	it("adopts after a crash, when only the journal was written", async () => {
		loseReply = timeout;
		await full();
		loseReply = null;
		// As the row stands between journalling the create and its outcome.
		db.exec(
			"UPDATE igpsport_attempts SET failures = 0, next_attempt_at = 0, last_error = NULL",
		);
		await poll(0);
		expect(uploads).toHaveLength(1);
		expect(library.size).toBe(2);
	});

	it("updates the adopted workout if the plan changed since", async () => {
		loseReply = timeout;
		await full();
		loseReply = null;
		calendar = [ride(1, "2026-12-29", "Sweet spot")];
		await poll(0);
		expect(library.get(100)?.title).toBe("29 Dec Sweet spot");
		expect(library.size).toBe(2);
	});

	it("deletes the stored workout if the ride was cancelled since", async () => {
		loseReply = timeout;
		await full();
		loseReply = null;
		calendar = [];
		await poll(0);
		expect(titles()).toEqual(["Athlete's own"]);
	});

	it("does not touch a lookalike from before the attempt", async () => {
		library.set(8, { title: "29 Dec Tempo", totalTime: 600 });
		loseReply = timeout;
		await full();
		library.delete(100); // The upload never arrived after all.
		calendar = [];
		loseReply = null;
		await full();
		expect([...library.keys()]).toEqual([7, 8]);

		calendar = [ride(1, "2026-12-29", "Tempo")];
		loseReply = timeout;
		await full();
		library.delete(101);
		loseReply = null;
		expect(await full()).toMatchObject({ created: 1 });
		expect([...library.keys()]).toEqual([7, 8, 102]);
	});

	it("does not touch a new workout with another title or length", async () => {
		loseReply = timeout;
		await full();
		library.delete(100);
		library.set(50, { title: "29 Dec Tempo", totalTime: 900 });
		library.set(51, { title: "Tempo", totalTime: 600 });
		loseReply = null;
		calendar = [];
		await full();
		expect([...library.keys()]).toEqual([7, 50, 51]);
	});

	it("keeps the first snapshot while the outcome is unknown", async () => {
		loseReply = timeout;
		await full();
		const stored = library.get(100);
		library.delete(100); // Stored late: not in the list of the next pass.
		const { fetch } = globalThis;
		globalThis.fetch = (async (input: string, init: RequestInit) => {
			if (input.endsWith("/EditCustomWorkOut")) return timeout();
			return fetch(input, init);
		}) as unknown as typeof globalThis.fetch;
		try {
			await full();
		} finally {
			globalThis.fetch = fetch;
		}
		if (stored) library.set(100, stored);
		loseReply = null;
		expect(await full()).toMatchObject({ created: 0, unchanged: 1 });
		expect(library.size).toBe(2);
	});

	it("adopts nothing after a refusal", async () => {
		uploadBroken = "Tempo";
		await full();
		library.set(50, { title: "29 Dec Tempo", totalTime: 600 });
		calendar = [];
		await full();
		expect([...library.keys()]).toEqual([7, 50]);
		expect(getIgpsportStatus(USER).lastError).toBeNull();
	});

	it("keeps two rides with the same title and length apart", async () => {
		calendar.push(ride(2, "2026-12-29", "Tempo"));
		loseReply = timeout;
		await full();
		loseReply = null;
		expect(await full()).toMatchObject({ created: 0, unchanged: 2 });
		expect(library.size).toBe(3);
		// Each has its own copy, so cancelling both leaves nothing behind.
		calendar = [];
		expect(await full()).toMatchObject({ removed: 2 });
		expect(titles()).toEqual(["Athlete's own"]);
	});
});

describe("a workout that keeps failing", () => {
	const attemptsAt = async (minutes: number) => {
		uploads = [];
		await poll(minutes);
		return uploads;
	};

	it("does not delay other changes or hide its error", async () => {
		uploadBroken = "Tempo";
		await full();
		const { lastSyncAt } = getIgpsportStatus(USER);
		calendar.push(ride(4, "2026-12-31", "Added"));
		expect(await attemptsAt(1)).toEqual(["31 Dec Added"]);
		expect(getIgpsportStatus(USER)).toMatchObject({ lastSyncAt });
		expect(lastSyncAt).toBeNull();

		const before = logins;
		await poll(2);
		expect(logins).toBe(before);
		expect(getIgpsportStatus(USER).lastError).toContain("29 Dec Tempo: ");
	});

	it("backs off from five minutes to one hour", async () => {
		uploadBroken = "Tempo";
		await poll(0);
		let at = 0;
		for (const wait of [5, 10, 20, 40, 60, 60]) {
			expect(await attemptsAt(at + wait - 1)).toEqual([]);
			at += wait;
			expect(await attemptsAt(at)).toEqual(["29 Dec Tempo"]);
		}
	});

	it("retries at once when its content changes or on a full pass", async () => {
		uploadBroken = "Tempo";
		await poll(0);
		await poll(5);
		calendar[0] = ride(1, "2026-12-29", "Tempo long");
		expect(await attemptsAt(6)).toEqual(["29 Dec Tempo long"]);
		// The backoff started over: five minutes again, not twenty.
		expect(await attemptsAt(11)).toEqual(["29 Dec Tempo long"]);

		uploadBroken = null;
		expect(await full()).toMatchObject({ created: 1, errors: [] });
		expect(getIgpsportStatus(USER).lastError).toBeNull();
	});

	it("backs off a failing delete by itself too", async () => {
		await full();
		calendar = calendar.slice(1);
		deleteBroken = true;
		await poll(0);
		const before = logins;
		await poll(4);
		expect(logins).toBe(before);
		expect(getIgpsportStatus(USER).lastError).toContain("cannot delete");

		deleteBroken = false;
		await poll(5);
		expect(titles()).toEqual(["04 Jan Long", "Athlete's own"]);
		expect(getIgpsportStatus(USER).lastError).toBeNull();
	});

	it("forgets a refused workout once its ride is cancelled", async () => {
		uploadBroken = "Tempo";
		await full();
		calendar = calendar.slice(1);
		const before = logins;
		await poll(1);
		expect(logins).toBe(before);
		expect(getIgpsportStatus(USER).lastError).toBeNull();
	});
});
