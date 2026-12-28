import { afterAll, describe, expect, it, mock } from "bun:test";

type CapturedLoopOptions = {
	model: string;
	threadId?: string;
	abortSignal?: AbortSignal;
	messages: Array<{ role: string; content: unknown }>;
};

let loopOptions: CapturedLoopOptions | null = null;
let logUpsertInput: unknown = null;
let narrativeInput: unknown = null;

mock.module("./coachSettings.js", () => ({
	getCoachModelSettings: async () => ({ coachModel: "global-model" }),
}));
mock.module("./planGuidance.js", () => ({
	hasPlanTarget: () => true,
}));
mock.module("./coachSystemPrompt.js", () => ({
	buildCoachSystemPrompt: async () => "coach prompt",
}));
mock.module("./providerConfig.js", () => ({
	getProviderConfig: async () => ({
		provider: "openrouter",
		apiKey: "key",
		apiKeyEnvName: "OPENROUTER_KEY",
		baseUrl: "http://example.test",
		includeReasoning: false,
	}),
}));
mock.module("./tools/registry.js", () => ({
	getToolDefinitions: () => [],
}));
mock.module("./planRefreshLogRepo.js", () => ({
	planRefreshLogRepo: {
		upsert: (_userId: string, input: unknown) => {
			logUpsertInput = input;
			return { id: "log-1" };
		},
	},
}));
mock.module("./trainingNotesRepo.js", () => ({
	trainingNotesRepo: {
		upsertCoachNarrative: (
			userId: string,
			weekKey: string,
			text: string,
			writtenDate: string,
		) => {
			narrativeInput = { userId, weekKey, text, writtenDate };
			return { id: "note-1" };
		},
	},
}));
mock.module("./trainerToolLoop.js", () => ({
	createTrainerToolLoop: (options: CapturedLoopOptions) => {
		loopOptions = options;
		return (async function* () {
			yield {
				type: "TEXT_MESSAGE_CONTENT",
				delta: "Week ahead: two rides.",
			};
			yield {
				type: "TOOL_RESULT",
				toolCallId: "tc-0",
				toolName: "get_health",
				content: "Resting HR 52",
				display: { days: [] },
				timestamp: 0,
			};
			yield {
				type: "TOOL_RESULT",
				toolCallId: "tc-1",
				toolName: "sync_training_plan",
				content: "Created 2 planned workout(s)",
				display: {
					targets: [
						{
							target: "intervalsIcu",
							created: [{}, {}],
							updated: [],
							errors: [],
						},
					],
					primary: "intervalsIcu",
					errors: [],
				},
				timestamp: 1,
			};
		})();
	},
}));

const { runPlanRefresh } = await import("./planRefreshRunner.js");
const { todayInTrainingTimezone } = await import("./trainingToday.js");

afterAll(() => {
	mock.restore();
});

describe("runPlanRefresh", () => {
	it("uses the global coach model, reads no thread, and writes the Refresh log and narrative", async () => {
		loopOptions = null;
		logUpsertInput = null;
		narrativeInput = null;

		// Sunday 18:30 UTC: 2026-W50 is the upcoming Plan week.
		const now = new Date("2026-12-06T18:30:00Z");
		const result = await runPlanRefresh(
			"user-a",
			"2026-W50",
			"2026-12-07",
			now,
		);
		expect(result).toEqual({
			ok: true,
			weekKey: "2026-W50",
			logId: "log-1",
			scheduledCount: 2,
			error: null,
		});
		const captured = loopOptions as CapturedLoopOptions | null;
		expect(captured?.model).toBe("global-model");
		expect(captured?.threadId).toBeUndefined();
		// ADR-0008: every run has a deadline, or it blocks the scheduler.
		expect(captured?.abortSignal).toBeInstanceOf(AbortSignal);
		expect(captured?.messages).toHaveLength(1);
		expect(String(captured?.messages[0].content)).toContain("Training state");
		expect(String(captured?.messages[0].content)).not.toContain(
			"conversation above",
		);
		expect(logUpsertInput).toMatchObject({
			weekKey: "2026-W50",
			weekStart: "2026-12-07",
			summary: "Week ahead: two rides.",
		});
		const persisted = logUpsertInput as {
			toolCalls: Array<{ id: string; name: string }>;
		};
		expect(persisted.toolCalls.map((tc) => tc.name)).toEqual([
			"sync_training_plan",
		]);
		expect(persisted.toolCalls[0]?.id).toBe("tc-1");
		expect(narrativeInput).toEqual({
			userId: "user-a",
			weekKey: "2026-W50",
			text: "Week ahead: two rides.",
			writtenDate: todayInTrainingTimezone("user-a", now),
		});
	});

	it("leaves the current week's narrative alone on a mid-week refresh", async () => {
		narrativeInput = null;
		// Tuesday: the coach's running narrative for 2026-W51 stays as written.
		const now = new Date("2026-12-15T10:00:00Z");
		const result = await runPlanRefresh(
			"user-a",
			"2026-W51",
			"2026-12-14",
			now,
		);

		expect(result.ok).toBe(true);
		expect(narrativeInput).toBeNull();
	});
});
