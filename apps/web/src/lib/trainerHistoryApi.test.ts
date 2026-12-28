import { afterEach, describe, expect, it } from "bun:test";
import {
	appendAnalysisToThread,
	deleteThread,
	fetchThreads,
	fetchTrainerHistory,
	renameThread,
	ThreadNotFoundError,
} from "./api";

const realFetch = globalThis.fetch;
afterEach(() => {
	globalThis.fetch = realFetch;
});

function respondWith(status: number, body: unknown = {}) {
	const requests: Array<{ method: string; url: string }> = [];
	globalThis.fetch = (async (url: string, init?: RequestInit) => {
		requests.push({ method: init?.method ?? "GET", url });
		return Response.json(body, { status });
	}) as typeof fetch;
	return requests;
}

describe("coach thread requests", () => {
	it("report a failed history load instead of an empty thread", async () => {
		respondWith(500);
		await expect(fetchTrainerHistory("t")).rejects.toThrow(
			"Failed to load messages",
		);
		respondWith(404);
		await expect(fetchTrainerHistory("t")).rejects.toBeInstanceOf(
			ThreadNotFoundError,
		);
	});

	it("report failed changes", async () => {
		respondWith(500, { error: "nope" });
		await expect(renameThread("t", "x")).rejects.toThrow("nope");
		await expect(deleteThread("t")).rejects.toThrow("nope");
		await expect(fetchThreads("general")).rejects.toThrow("nope");
	});

	it("add an analysis with a single append", async () => {
		const requests = respondWith(200, { ok: true });
		await appendAnalysisToThread("t", "report");
		expect(requests).toEqual([
			{ method: "POST", url: "/api/trainer/history/t/messages" },
		]);
	});
});
