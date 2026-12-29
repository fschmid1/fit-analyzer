import { afterEach, beforeEach, describe, expect, it, spyOn } from "bun:test";
import {
	deleteIntervalsIcuEvents,
	fetchIntervalsIcuAthlete,
	fetchIntervalsIcuStreams,
	upsertIntervalsIcuEvents,
} from "./intervalsIcuClient.js";

// A local server stands in for intervals.icu, so that Bun's own fetch is what
// gets aborted. The tests fire the timeout themselves instead of waiting.
const realFetch = globalThis.fetch;
let respond: () => Response | Promise<Response>;
let timeout: AbortController;
let timeoutSpy: ReturnType<typeof spyOn>;
let server: ReturnType<typeof Bun.serve>;

const fireTimeout = () =>
	timeout.abort(new DOMException("The operation timed out.", "TimeoutError"));

beforeEach(() => {
	timeout = new AbortController();
	timeoutSpy = spyOn(AbortSignal, "timeout").mockImplementation(
		() => timeout.signal,
	);
	server = Bun.serve({ port: 0, fetch: () => respond() });
	globalThis.fetch = ((_url: string, init?: RequestInit) =>
		realFetch(server.url, init)) as typeof fetch;
});

afterEach(() => {
	globalThis.fetch = realFetch;
	timeoutSpy.mockRestore();
	// Not awaited: it would wait for the request that is never answered.
	void server.stop(true);
});

describe("intervals.icu requests", () => {
	it("returns the parsed body, with a 30 s limit", async () => {
		respond = () => Response.json({ id: "i1", name: "Ada" });
		expect(await fetchIntervalsIcuAthlete("key")).toEqual({
			id: "i1",
			name: "Ada",
		});
		expect(timeoutSpy).toHaveBeenCalledWith(30_000);
	});

	it("gives a bulk write longer, as it may land after we give up", async () => {
		respond = () => Response.json([]);
		await upsertIntervalsIcuEvents("key", [
			{
				uid: "u",
				external_id: "u",
				category: "WORKOUT",
				type: "Ride",
				start_date_local: "2026-12-30T17:00:00",
				name: "Tempo",
				description: "",
				moving_time: 3600,
			},
		]);
		expect(timeoutSpy).toHaveBeenCalledWith(120_000);
	});

	it("accepts an empty body where none is read", async () => {
		respond = () => new Response(null, { status: 204 });
		await deleteIntervalsIcuEvents("key", [1]);
	});

	it("keeps the status and the body in an HTTP error", async () => {
		respond = () => new Response("bad key", { status: 401 });
		await expect(fetchIntervalsIcuAthlete("key")).rejects.toThrow(
			"intervals.icu GET /api/v1/athlete/0 failed: 401 bad key",
		);
	});

	it("reports a request that never gets an answer", async () => {
		respond = () => {
			fireTimeout();
			return new Promise<Response>(() => {});
		};
		// Exact, so that it cannot read as an auth error, which stops the poller.
		await expect(fetchIntervalsIcuAthlete("key")).rejects.toThrow(
			/^intervals\.icu GET \/api\/v1\/athlete\/0 failed: timed out after 30 seconds$/,
		);
	});

	it("reports a body that stalls after the headers", async () => {
		respond = () =>
			new Response(
				new ReadableStream({
					start: (controller) => controller.enqueue("[{"),
				}),
			);
		const toServer = globalThis.fetch;
		globalThis.fetch = (async (url: string, init?: RequestInit) => {
			const res = await toServer(url, init);
			// The headers are in; let the client start reading first.
			setTimeout(fireTimeout);
			return res;
		}) as typeof fetch;
		await expect(fetchIntervalsIcuStreams("key", "i1")).rejects.toThrow(
			"failed: timed out after 30 seconds",
		);
	});

	it("does not call another network failure a timeout", async () => {
		globalThis.fetch = (async () => {
			throw new Error("connection refused");
		}) as unknown as typeof fetch;
		await expect(fetchIntervalsIcuAthlete("key")).rejects.toThrow(
			/^connection refused$/,
		);
	});
});
