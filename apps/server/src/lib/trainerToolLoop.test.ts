import { afterEach, describe, expect, it } from "bun:test";
import type { ToolDefinition } from "@fit-analyzer/shared";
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
