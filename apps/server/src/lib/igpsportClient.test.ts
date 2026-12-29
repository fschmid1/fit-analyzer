import { afterAll, beforeEach, describe, expect, it } from "bun:test";
import {
	IgpsportAuthError,
	IgpsportRefusedError,
	listIgpsportWorkouts,
	loginToIgpsport,
	saveIgpsportWorkout,
} from "./igpsportClient.js";

let respond: (url: URL) => Response;
let requests: number;

const realFetch = globalThis.fetch;
globalThis.fetch = (async (input: string) => {
	requests += 1;
	return respond(new URL(input));
}) as unknown as typeof fetch;
afterAll(() => {
	globalThis.fetch = realFetch;
});
beforeEach(() => {
	requests = 0;
});

const ok = (data: unknown) => Response.json({ code: 0, message: "", data });
const entry = (id: number) => ({ id, title: `W${id}`, totalTime: 600 });
const entries = (count: number) =>
	Array.from({ length: count }, (_, i) => entry(i + 1));

/** Serves `all` in pages of at most `cap`, whatever size was asked for. */
const paged =
	(all: unknown[], cap: number, extra: object = {}) =>
	(url: URL) => {
		const page = Number(url.searchParams.get("PageIndex"));
		const size = Math.min(cap, Number(url.searchParams.get("PageSize")));
		return ok({ items: all.slice((page - 1) * size, page * size), ...extra });
	};
const list = async () => [...(await listIgpsportWorkouts("token")).keys()];

describe("iGPSPORT workout list", () => {
	it("reads ids, titles and lengths from both known shapes", async () => {
		const expected = new Map([[5, { title: "W5", totalTime: 600 }]]);
		respond = () => ok({ total: 1, items: [entry(5)] });
		expect(await listIgpsportWorkouts("token")).toEqual(expected);
		respond = () => ok([{ workoutId: 5, title: "W5", totalTime: 600 }]);
		expect(await listIgpsportWorkouts("token")).toEqual(expected);
	});

	it("accepts missing items only for a total of zero", async () => {
		for (const data of [
			{ total: 0, items: null },
			{ total: 0 },
			{ items: [] },
		]) {
			respond = () => ok(data);
			expect(await list()).toEqual([]);
		}
	});

	it("rejects shapes it does not know instead of reading them as empty", async () => {
		for (const data of [
			null,
			undefined,
			true,
			{},
			{ items: null },
			{ total: 3, items: null },
			{ total: 0, items: {} },
			{ total: 1, rows: [entry(1)] },
		]) {
			respond = () => ok(data);
			await expect(list()).rejects.toThrow("unexpected workout list");
		}
	});

	it("reads every page when the server caps the page size", async () => {
		respond = paged(entries(45), 20);
		expect(await list()).toHaveLength(45);
		respond = paged(entries(45), 20, { total: 45 });
		requests = 0;
		expect(await list()).toHaveLength(45);
		expect(requests).toBe(3);
	});

	it("stops when the server ignores the page number", async () => {
		respond = () => ok(entries(3));
		expect(await list()).toEqual([1, 2, 3]);
	});

	it("rejects a list that falls short of its total", async () => {
		respond = paged(entries(20), 20, { total: 45 });
		await expect(list()).rejects.toThrow("20 of 45");
	});

	it("rejects a list that never ends", async () => {
		respond = (url) =>
			ok([entry(Number(url.searchParams.get("PageIndex")) + 1)]);
		await expect(list()).rejects.toThrow("did not end");
	});
});

describe("iGPSPORT errors", () => {
	const errorOf = (promise: Promise<unknown>) =>
		promise.then(
			() => null,
			(err) => err,
		);

	it("treats only code 1002 as rejected credentials", async () => {
		const signIn = () => errorOf(loginToIgpsport("me", "pw"));
		respond = () =>
			Response.json({ code: 1002, message: "Password error" }, { status: 403 });
		expect(await signIn()).toBeInstanceOf(IgpsportAuthError);

		for (const response of [
			() => Response.json({ code: 1, message: "Blocked" }, { status: 403 }),
			() => Response.json({ code: 9, message: "Slow down" }, { status: 429 }),
			() => new Response("<html>", { status: 403 }),
			() => ok(null),
		]) {
			respond = response;
			const err = await signIn();
			expect(err).toBeInstanceOf(Error);
			expect(err).not.toBeInstanceOf(IgpsportAuthError);
		}
	});

	it("tells a refused upload from one with an unknown outcome", async () => {
		const upload = () =>
			errorOf(
				saveIgpsportWorkout(
					"token",
					{
						title: "T",
						description: "",
						totalTime: 600,
						workoutType: "bike",
						sportBigType: 1,
						allowDeletion: true,
						structure: [],
					},
					null,
				),
			);
		respond = () => Response.json({ code: 7, message: "no" }, { status: 400 });
		expect(await upload()).toBeInstanceOf(IgpsportRefusedError);

		for (const response of [
			() => Response.json({ code: 7, message: "oops" }, { status: 500 }),
			() => Response.json({ message: "odd" }, { status: 400 }),
			() => new Response("<html>"),
			() => ok(null),
		]) {
			respond = response;
			const err = await upload();
			expect(err).toBeInstanceOf(Error);
			expect(err).not.toBeInstanceOf(IgpsportRefusedError);
		}
	});
});
