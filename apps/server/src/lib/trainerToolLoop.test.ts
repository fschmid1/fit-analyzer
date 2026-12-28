import { afterEach, describe, expect, it } from "bun:test";
import { StreamProcessor, type StreamChunk } from "@tanstack/ai";
import type { ToolDefinition } from "@fit-analyzer/shared";
import {
	accumulateChunk,
	createLoopAccumulator,
} from "./trainerLoopAccumulator.js";
import { createTrainerToolLoop } from "./trainerToolLoop.js";
import { registerTool } from "./tools/registry.js";

const recordDefinition: ToolDefinition = {
	name: "record_training_note",
	description: "test",
	parameters: { type: "object", properties: {}, required: [] },
};

const originalFetch = globalThis.fetch;

afterEach(() => {
	globalThis.fetch = originalFetch;
});

function sse(events: unknown[]): string {
	return `${events.map((event) => `data: ${JSON.stringify(event)}\n\n`).join("")}data: [DONE]\n\n`;
}

describe("createTrainerToolLoop silent tools", () => {
	it("suppresses record_training_note stream chunks but still executes it", async () => {
		let executed = 0;
		registerTool(recordDefinition, async () => {
			executed++;
			return {
				id: "",
				name: "record_training_note",
				content: "Saved",
				display: null,
			};
		});

		const responses = [
			sse([
				{
					choices: [
						{
							delta: {
								tool_calls: [
									{
										index: 0,
										id: "call_1",
										function: {
											name: "record_training_note",
											arguments: '{"type":"feedback","text":"x"}',
										},
									},
								],
							},
							finish_reason: "tool_calls",
						},
					],
				},
			]),
			sse([
				{
					choices: [
						{
							delta: { content: "Done." },
							finish_reason: "stop",
						},
					],
				},
			]),
		];
		globalThis.fetch = (async () => {
			const body = responses.shift() ?? "";
			return new Response(body, { status: 200 });
		}) as unknown as typeof fetch;

		const chunks: Array<{ type: string; toolName?: string }> = [];
		for await (const chunk of createTrainerToolLoop({
			baseUrl: "http://example.test",
			apiKey: "key",
			model: "test-model",
			systemPrompt: "system",
			messages: [{ role: "user", content: "hi" }],
			provider: "openrouter",
			userId: "user-a",
			tools: [recordDefinition],
		})) {
			chunks.push(chunk as { type: string; toolName?: string });
		}

		expect(executed).toBe(1);
		expect(
			chunks.filter(
				(c) =>
					c.type.startsWith("TOOL_") || c.toolName === "record_training_note",
			),
		).toHaveLength(0);
		expect(
			chunks.some(
				(c) =>
					c.type === "TEXT_MESSAGE_CONTENT" &&
					(c as { delta?: string }).delta === "Done.",
			),
		).toBe(true);
	});
});

const loopOptions = {
	baseUrl: "http://example.test",
	apiKey: "key",
	model: "test-model",
	systemPrompt: "system",
	messages: [{ role: "user" as const, content: "hi" }],
	provider: "openrouter" as const,
	userId: "user-a",
};

const textEvent = (content: string, finish_reason: string | null = null) => ({
	choices: [{ delta: { content }, finish_reason }],
});

const toolCallEvent = (name: string) => ({
	choices: [
		{
			delta: {
				tool_calls: [{ index: 0, id: "call_1", function: { name } }],
			},
			finish_reason: "tool_calls",
		},
	],
});

function respondWith(...bodies: string[]) {
	globalThis.fetch = (async () =>
		new Response(bodies.shift() ?? "")) as unknown as typeof fetch;
}

describe("createTrainerToolLoop text across rounds", () => {
	const lookup: ToolDefinition = {
		name: "test_lookup",
		description: "test",
		parameters: { type: "object", properties: {}, required: [] },
	};

	async function runTwoRounds() {
		registerTool(lookup, async () => ({
			id: "",
			name: "test_lookup",
			content: "found",
			display: null,
		}));
		respondWith(
			sse([textEvent("Let me check."), toolCallEvent("test_lookup")]),
			sse([
				textEvent("\n"),
				textEvent("## Overview\n"),
				textEvent("Good ride.", "stop"),
			]),
		);
		return Array.fromAsync(
			createTrainerToolLoop({ ...loopOptions, tools: [lookup] }),
		);
	}

	it("separates the rounds with one paragraph break", async () => {
		const acc = createLoopAccumulator();
		for (const chunk of await runTwoRounds()) accumulateChunk(acc, chunk);

		expect(acc.text).toBe("Let me check.\n\n## Overview\nGood ride.");
	});

	it("streams deltas only, and the web client still rebuilds each segment", async () => {
		const chunks = await runTwoRounds();
		expect(
			chunks.some((c) => c.type === "TEXT_MESSAGE_CONTENT" && "content" in c),
		).toBe(false);

		const processor = new StreamProcessor();
		for (const chunk of chunks) processor.processChunk(chunk as StreamChunk);
		processor.finalizeStream();

		const texts = processor
			.getMessages()
			.flatMap((m) => m.parts)
			.flatMap((p) => (p.type === "text" ? [p.content.trim()] : []));
		expect(texts).toEqual(["Let me check.", "## Overview\nGood ride."]);
	});
});

describe("createTrainerToolLoop deadline", () => {
	it("gives up on a tool that never settles", async () => {
		const hanging: ToolDefinition = {
			name: "test_hanging",
			description: "test",
			parameters: { type: "object", properties: {}, required: [] },
		};
		registerTool(hanging, () => new Promise(() => {}));
		respondWith(sse([toolCallEvent("test_hanging")]));

		await expect(
			Array.fromAsync(
				createTrainerToolLoop({
					...loopOptions,
					tools: [hanging],
					abortSignal: AbortSignal.timeout(20),
				}),
			),
		).rejects.toThrow("timed out");
	});

	it("gives up on a provider that never answers", async () => {
		const server = Bun.serve({
			port: 0,
			fetch: () => new Promise<Response>(() => {}),
		});
		try {
			await expect(
				Array.fromAsync(
					createTrainerToolLoop({
						...loopOptions,
						baseUrl: `http://localhost:${server.port}`,
						tools: [],
						abortSignal: AbortSignal.timeout(50),
					}),
				),
			).rejects.toThrow("timed out");
		} finally {
			server.stop(true);
		}
	});
});

describe("createTrainerToolLoop execution-time whitelist", () => {
	it("rejects a disallowed tool name without executing its handler", async () => {
		let executed = 0;
		const disallowedDefinition: ToolDefinition = {
			name: "sync_training_plan",
			description: "test",
			parameters: { type: "object", properties: {}, required: [] },
		};
		const allowedDefinition: ToolDefinition = {
			name: "activity_lookup",
			description: "test",
			parameters: { type: "object", properties: {}, required: [] },
		};
		registerTool(disallowedDefinition, async () => {
			executed++;
			return {
				id: "",
				name: "sync_training_plan",
				content: "should not run",
				display: null,
			};
		});
		registerTool(allowedDefinition, async () => ({
			id: "",
			name: "activity_lookup",
			content: "ok",
			display: null,
		}));

		const responses = [
			sse([
				{
					choices: [
						{
							delta: {
								tool_calls: [
									{
										index: 0,
										id: "call_bad",
										function: {
											name: "sync_training_plan",
											arguments: "{}",
										},
									},
								],
							},
							finish_reason: "tool_calls",
						},
					],
				},
			]),
			sse([
				{
					choices: [
						{
							delta: { content: "Refused." },
							finish_reason: "stop",
						},
					],
				},
			]),
		];
		const sentBodies: Array<{
			tools?: Array<{ function: { name: string } }>;
		}> = [];
		globalThis.fetch = (async (_url: string, init?: RequestInit) => {
			if (init?.body) {
				sentBodies.push(JSON.parse(String(init.body)));
			}
			const body = responses.shift() ?? "";
			return new Response(body, { status: 200 });
		}) as unknown as typeof fetch;

		const chunks: Array<{ type: string; toolName?: string; error?: string }> =
			[];
		for await (const chunk of createTrainerToolLoop({
			baseUrl: "http://example.test",
			apiKey: "key",
			model: "test-model",
			systemPrompt: "system",
			messages: [{ role: "user", content: "hi" }],
			provider: "openrouter",
			userId: "user-a",
			tools: [disallowedDefinition, allowedDefinition],
			allowedToolNames: ["activity_lookup"],
		})) {
			chunks.push(chunk as { type: string; toolName?: string; error?: string });
		}

		expect(executed).toBe(0);
		expect(sentBodies[0]?.tools?.map((t) => t.function.name)).toEqual([
			"activity_lookup",
		]);
		const toolResult = chunks.find((c) => c.type === "TOOL_RESULT");
		expect(toolResult?.toolName).toBe("sync_training_plan");
		expect(toolResult?.error).toContain("not allowed");
	});
});
