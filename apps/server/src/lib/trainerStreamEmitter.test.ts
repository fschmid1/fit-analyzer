import { afterEach, describe, expect, it } from "bun:test";
import type { StreamChunk } from "@tanstack/ai";
import { streamOllamaDeltas } from "./ollamaTrainerStream.js";
import { streamOpenAiDeltas } from "./trainerStream.js";
import { emitProviderStream } from "./trainerStreamEmitter.js";

const originalFetch = globalThis.fetch;
afterEach(() => {
	globalThis.fetch = originalFetch;
});

const run = { model: "m", runId: "run", messageId: "msg" };

/** Collects what was emitted before a failure, along with the failure. */
async function emit(
	provider: "openrouter" | "ollama",
	body: string,
	includeReasoning = true,
) {
	globalThis.fetch = (async () =>
		new Response(body)) as unknown as typeof fetch;
	const options = {
		baseUrl: "http://example.test",
		apiKey: "key",
		model: "m",
		systemPrompt: "",
		messages: [],
		includeReasoning,
	};
	const chunks: StreamChunk[] = [];
	let error: string | null = null;
	try {
		for await (const chunk of emitProviderStream(
			provider === "ollama"
				? streamOllamaDeltas(options)
				: streamOpenAiDeltas(options),
			run,
		)) {
			chunks.push(chunk);
		}
	} catch (err) {
		error = (err as Error).message;
	}
	return { chunks, error, last: chunks.at(-1) };
}

const sse = (...events: unknown[]) =>
	events.map((e) => `data: ${JSON.stringify(e)}\n\n`).join("");
const choice = (delta: unknown, finish_reason: string | null = null) => ({
	choices: [{ delta, finish_reason }],
});
const ndjson = (...events: unknown[]) =>
	events.map((e) => `${JSON.stringify(e)}\n`).join("");

describe("OpenRouter stream", () => {
	it("fails on an error chunk sent mid-stream", async () => {
		const { error, chunks } = await emit(
			"openrouter",
			`${sse(choice({ content: "Half a " }), {
				error: { code: 502, message: "Upstream overloaded" },
				choices: [{ delta: { content: "" }, finish_reason: "error" }],
			})}data: [DONE]\n\n`,
		);
		expect(error).toBe("Upstream overloaded");
		expect(chunks.some((c) => c.type === "RUN_FINISHED")).toBe(false);
	});

	it("fails when the connection ends without a terminal marker", async () => {
		const { error } = await emit(
			"openrouter",
			sse(choice({ content: "Half a " })),
		);
		expect(error).toContain("cut off");
	});

	it("keeps the real finish reason when a later chunk sends null", async () => {
		const { last } = await emit(
			"openrouter",
			`${sse(choice({ content: "Long" }, "length"), {
				...choice({ content: "" }),
				usage: { prompt_tokens: 3, completion_tokens: 2, total_tokens: 5 },
			})}data: [DONE]\n\n`,
		);
		expect(last).toMatchObject({
			type: "RUN_FINISHED",
			finishReason: "length",
			usage: { promptTokens: 3, completionTokens: 2, totalTokens: 5 },
		});
	});

	it("accepts [DONE] alone and skips SSE comments", async () => {
		const { error, last } = await emit(
			"openrouter",
			`: OPENROUTER PROCESSING\n\n${sse(choice({ content: "Hi" }))}data: [DONE]`,
		);
		expect(error).toBeNull();
		expect(last).toMatchObject({ finishReason: "stop" });
	});

	it("joins tool-call fragments by index", async () => {
		const call = (index: number, id?: string, name?: string, args?: string) =>
			choice({
				tool_calls: [{ index, id, function: { name, arguments: args } }],
			});
		const { chunks, last } = await emit(
			"openrouter",
			sse(
				call(0, "a", "first", '{"x":'),
				call(1, "b", "second", "{}"),
				call(0, undefined, undefined, "1}"),
				choice({}, "tool_calls"),
			),
		);
		expect(chunks.filter((c) => c.type === "TOOL_CALL_END")).toMatchObject([
			{ toolCallId: "a", toolName: "first", input: { x: 1 } },
			{ toolCallId: "b", toolName: "second", input: {} },
		]);
		expect(last).toMatchObject({ finishReason: "tool_calls" });
		expect(chunks.some((c) => c.type === "TEXT_MESSAGE_END")).toBe(false);
	});

	it("emits reasoning only when asked to", async () => {
		const body = sse(choice({ reasoning: "hmm" }), choice({}, "stop"));
		const steps = async (include: boolean) =>
			(await emit("openrouter", body, include)).chunks.filter((c) =>
				c.type.startsWith("STEP_"),
			).length;
		expect(await steps(true)).toBe(2);
		expect(await steps(false)).toBe(0);
	});
});

describe("Ollama stream", () => {
	it("fails on an error line sent mid-stream", async () => {
		const { error } = await emit(
			"ollama",
			ndjson({ message: { content: "Half" } }, { error: "model crashed" }),
		);
		expect(error).toBe("model crashed");
	});

	it("fails when the connection ends before done", async () => {
		const { error } = await emit(
			"ollama",
			ndjson({ message: { content: "Half" } }),
		);
		expect(error).toContain("cut off");
	});

	it("infers tool_calls, sends whole arguments and always emits reasoning", async () => {
		const { chunks, last } = await emit(
			"ollama",
			ndjson(
				{ message: { thinking: "hmm" } },
				{
					message: {
						tool_calls: [
							{ id: "a", function: { name: "lookup", arguments: { x: 1 } } },
						],
					},
				},
				{ done: true, done_reason: "stop", prompt_eval_count: 4 },
			),
			false,
		);
		expect(chunks.some((c) => c.type === "STEP_FINISHED")).toBe(true);
		expect(chunks.find((c) => c.type === "TOOL_CALL_END")).toMatchObject({
			toolCallId: "a",
			input: { x: 1 },
		});
		expect(last).toMatchObject({
			finishReason: "tool_calls",
			usage: { promptTokens: 4 },
		});
	});
});
