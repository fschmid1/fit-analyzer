import { afterEach, describe, expect, it } from "bun:test";
import { publishStravaDescription, removeStravaDescription } from "./api.js";

const originalFetch = globalThis.fetch;

afterEach(() => {
	globalThis.fetch = originalFetch;
});

function captureFetch(): Array<{ url: string; method: string }> {
	const calls: Array<{ url: string; method: string }> = [];
	globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
		calls.push({
			url: String(input),
			method: init?.method ?? "GET",
		});
		return new Response(JSON.stringify({ status: "published" }), {
			status: 200,
			headers: { "Content-Type": "application/json" },
		});
	}) as typeof fetch;
	return calls;
}

describe("Strava description API routes", () => {
	it("posts a publish to the /publish route", async () => {
		const calls = captureFetch();
		await publishStravaDescription("activity-1", { force: true });
		expect(calls).toEqual([
			{
				url: "/api/activities/activity-1/strava-description/publish",
				method: "POST",
			},
		]);
	});

	it("deletes the managed block through the description route", async () => {
		const calls = captureFetch();
		await removeStravaDescription("activity-1", { force: true });
		expect(calls).toEqual([
			{
				url: "/api/activities/activity-1/strava-description?force=1",
				method: "DELETE",
			},
		]);
	});
});
