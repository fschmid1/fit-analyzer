import { afterEach, describe, expect, it } from "bun:test";
import { streamActivityAnalysis } from "./api";

const originalFetch = globalThis.fetch;

afterEach(() => {
	globalThis.fetch = originalFetch;
});

function respondWith(...payloads: string[]) {
	const body = payloads.map((payload) => `data: ${payload}\n\n`).join("");
	globalThis.fetch = (async () =>
		new Response(body)) as unknown as typeof fetch;
}

const text = (delta: string, content = delta) =>
	JSON.stringify({ type: "TEXT_MESSAGE_CONTENT", delta, content });

const finished = JSON.stringify({ type: "RUN_FINISHED" });

describe("streamActivityAnalysis", () => {
	it("rejects when the server reports a run error", async () => {
		respondWith(
			text("Half a "),
			JSON.stringify({ type: "RUN_ERROR", error: { message: "Model down" } }),
			"[DONE]",
		);
		await expect(streamActivityAnalysis("a1", {})).rejects.toThrow(
			"Model down",
		);
	});

	it("appends only the delta of each chunk", async () => {
		const seen: string[] = [];
		respondWith(
			text("Good ", "Good "),
			text("ride", "Good ride"),
			finished,
			"[DONE]",
		);
		const result = await streamActivityAnalysis("a1", {
			onText: (value) => seen.push(value),
		});
		expect(result).toEqual({ text: "Good ride", end: "finished" });
		expect(seen.at(-1)).toBe("Good ride");
	});

	it("skips malformed chunks", async () => {
		respondWith("{oops", text("ok"), finished, "[DONE]");
		expect(await streamActivityAnalysis("a1", {})).toEqual({
			text: "ok",
			end: "finished",
		});
	});

	it("does not pass off an error in a callback as a malformed chunk", async () => {
		respondWith(text("ok"), "[DONE]");
		const failing = streamActivityAnalysis("a1", {
			onText: () => {
				throw new Error("render failed");
			},
		});
		await expect(failing).rejects.toThrow("render failed");
	});

	it("tells a stream that closed early from a finished one", async () => {
		respondWith(text("Half"));
		expect(await streamActivityAnalysis("a1", {})).toEqual({
			text: "Half",
			end: "lost",
		});
	});

	it("does not pass off a stopped analysis as a report", async () => {
		respondWith(text("Half"), "[DONE]");
		expect(await streamActivityAnalysis("a1", {})).toEqual({
			text: "Half",
			end: "stopped",
		});
	});
});
