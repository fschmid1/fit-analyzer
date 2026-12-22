import { describe, expect, it } from "bun:test";
import type { ProviderConfig } from "./providerConfig.js";
import { runServerCoachRun } from "./serverCoachRun.js";

const provider: ProviderConfig = {
	provider: "openrouter",
	apiKey: "key",
	apiKeyEnvName: "OPENROUTER_KEY",
	baseUrl: "http://example.test",
	includeReasoning: false,
};

function baseOptions(
	overrides: Partial<Parameters<typeof runServerCoachRun>[0]> = {},
) {
	return {
		userId: "u1",
		systemPrompt: "system",
		messages: [{ role: "user" as const, content: "hi" }],
		tools: [],
		deps: {
			resolveCoach: async () => ({
				model: "test-model",
				providerConfig: provider,
			}),
		},
		...overrides,
	};
}

describe("runServerCoachRun", () => {
	it("returns missing_api_key without calling beforeProvider or the loop", async () => {
		let beforeCalls = 0;
		let loopCalls = 0;
		const result = await runServerCoachRun(
			baseOptions({
				beforeProvider: () => {
					beforeCalls++;
					return true;
				},
				deps: {
					resolveCoach: async () => ({
						model: "test-model",
						providerConfig: { ...provider, apiKey: undefined },
					}),
					createLoop: async function* () {
						loopCalls++;
						yield undefined as never;
					},
				},
			}),
		);
		expect(result).toEqual({
			ok: false,
			reason: "missing_api_key",
			error: "OPENROUTER_KEY is not configured",
			apiKeyEnvName: "OPENROUTER_KEY",
		});
		expect(beforeCalls).toBe(0);
		expect(loopCalls).toBe(0);
	});

	it("returns daily_cap when beforeProvider refuses", async () => {
		const result = await runServerCoachRun(
			baseOptions({
				beforeProvider: () => false,
				deps: {
					resolveCoach: async () => ({
						model: "test-model",
						providerConfig: provider,
					}),
					createLoop: async function* (loopOptions) {
						if (loopOptions.abortSignal?.aborted) {
							yield undefined as never;
							return;
						}
						throw new Error("should not be called");
					},
				},
			}),
		);
		expect(result).toEqual({
			ok: false,
			reason: "daily_cap",
			error: "Daily model-call cap reached",
		});
	});

	it("accumulates text and tool calls from the loop", async () => {
		const result = await runServerCoachRun(
			baseOptions({
				deps: {
					resolveCoach: async () => ({
						model: "test-model",
						providerConfig: provider,
					}),
					createLoop: async function* () {
						yield {
							type: "TEXT_MESSAGE_START",
							messageId: "m1",
							role: "assistant",
							timestamp: 0,
						} as never;
						yield {
							type: "TEXT_MESSAGE_CONTENT",
							delta: "Good ride.",
							content: "Good ride.",
							timestamp: 0,
						} as never;
						yield {
							type: "TOOL_RESULT",
							toolCallId: "tc1",
							toolName: "activity_lookup",
							content: "ok",
							display: null,
							timestamp: 0,
						} as never;
					},
				},
			}),
		);
		expect(result.ok).toBe(true);
		if (result.ok) {
			expect(result.text).toBe("Good ride.");
			expect(result.toolCalls.map((t) => t.name)).toEqual(["activity_lookup"]);
		}
	});

	it("maps RUN_ERROR and thrown provider failures to provider_error", async () => {
		const runError = await runServerCoachRun(
			baseOptions({
				deps: {
					resolveCoach: async () => ({
						model: "test-model",
						providerConfig: provider,
					}),
					createLoop: async function* () {
						yield {
							type: "RUN_ERROR",
							error: { message: "provider rejected" },
							timestamp: 0,
						} as never;
					},
				},
			}),
		);
		expect(runError).toEqual({
			ok: false,
			reason: "provider_error",
			error: "provider rejected",
		});

		const emptyError = await runServerCoachRun(
			baseOptions({
				deps: {
					resolveCoach: async () => ({
						model: "test-model",
						providerConfig: provider,
					}),
					createLoop: async function* () {
						yield {
							type: "RUN_ERROR",
							error: { message: "" },
							timestamp: 0,
						} as never;
					},
				},
			}),
		);
		expect(emptyError).toEqual({
			ok: false,
			reason: "provider_error",
			error: "Coach run failed",
		});

		const thrown = await runServerCoachRun(
			baseOptions({
				deps: {
					resolveCoach: async () => ({
						model: "test-model",
						providerConfig: provider,
					}),
					createLoop: async function* (loopOptions) {
						if (loopOptions.abortSignal?.aborted) {
							yield undefined as never;
							return;
						}
						throw new Error("network down");
					},
				},
			}),
		);
		expect(thrown).toEqual({
			ok: false,
			reason: "provider_error",
			error: "network down",
		});
	});

	it("returns aborted when an external abort signal fires", async () => {
		const controller = new AbortController();
		let signalStarted: () => void = () => {};
		const started = new Promise<void>((resolve) => {
			signalStarted = resolve;
		});
		const run = runServerCoachRun(
			baseOptions({
				abortSignal: controller.signal,
				deps: {
					resolveCoach: async () => ({
						model: "test-model",
						providerConfig: provider,
					}),
					createLoop: (loopOptions) => {
						return (async function* () {
							signalStarted();
							await new Promise<void>((resolve) => {
								loopOptions.abortSignal?.addEventListener("abort", () =>
									resolve(),
								);
							});
							yield undefined as never;
						})();
					},
				},
			}),
		);
		await started;
		controller.abort();
		expect(await run).toEqual({
			ok: false,
			reason: "aborted",
			error: "Coach run was aborted",
		});
	});

	it("aborts a stalled loop at the run deadline and returns timeout", async () => {
		let sawAbort = false;
		const started = Date.now();
		const result = await runServerCoachRun(
			baseOptions({
				timeoutMs: 20,
				deps: {
					resolveCoach: async () => ({
						model: "test-model",
						providerConfig: provider,
					}),
					createLoop: (loopOptions) => {
						return (async function* () {
							await new Promise<void>((resolve) => {
								loopOptions.abortSignal?.addEventListener("abort", () => {
									sawAbort = true;
									resolve();
								});
							});
						})();
					},
				},
			}),
		);
		expect(result).toEqual({
			ok: false,
			reason: "timeout",
			error: "Coach run timed out",
		});
		expect(sawAbort).toBe(true);
		expect(Date.now() - started).toBeLessThan(1000);
	});
});
