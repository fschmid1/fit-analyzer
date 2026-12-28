import "./testAppDb.js";
import { afterAll, expect, it, mock } from "bun:test";
import type { TrainerToolLoopOptions } from "./trainerToolLoop.js";

process.env.OPENROUTER_KEY = "test-key";
let loopOptions: TrainerToolLoopOptions | undefined;
mock.module("./trainerToolLoop.js", () => ({
	createTrainerToolLoop: (options: TrainerToolLoopOptions) => {
		loopOptions = options;
		return [];
	},
}));
const { runHiddenTrainingStateCall } = await import(
	"./hiddenTrainingStateCall.js"
);

afterAll(() => {
	mock.restore();
});

it("gives the hidden call a deadline (ADR-0008)", async () => {
	await runHiddenTrainingStateCall({
		userId: "user-a",
		instructionPrompt: "",
		userMessage: "",
		maxToolRounds: 1,
		failureMessage: "failed",
		onMissingApiKey: () => {},
	});
	expect(loopOptions?.abortSignal).toBeInstanceOf(AbortSignal);
});
