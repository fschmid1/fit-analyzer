import type { TrainerMessage } from "@fit-analyzer/shared";
import { describe, expect, it } from "bun:test";
import {
	findRetryQuestion,
	getContentSize,
	getToolCallsFromParts,
	toUIMessage,
} from "./trainerHelpers";

function message(
	id: string,
	role: "user" | "assistant",
	extra: Partial<TrainerMessage> = {},
): TrainerMessage {
	return {
		id,
		role,
		content: id,
		createdAt: "2026-01-01T00:00:00.000Z",
		...extra,
	};
}

describe("findRetryQuestion", () => {
	const messages = [
		message("a0", "assistant"),
		message("q1", "user"),
		message("a1", "assistant"),
		message("q2", "user"),
		message("a2", "assistant"),
	].map(toUIMessage);

	it("asks the retried question again, dropping what followed it", () => {
		const retry = findRetryQuestion(messages, "q1");
		expect(retry?.question.id).toBe("q1");
		expect(retry?.kept.map((m) => m.id)).toEqual(["a0", "q1"]);
	});

	it("asks the question a reply answers again", () => {
		const retry = findRetryQuestion(messages, "a2");
		expect(retry?.question.id).toBe("q2");
		expect(retry?.kept.map((m) => m.id)).toEqual(["a0", "q1", "a1", "q2"]);
	});

	it("finds nothing for a reply without a loaded question", () => {
		expect(findRetryQuestion(messages, "a0")).toBeNull();
		expect(findRetryQuestion(messages, "missing")).toBeNull();
	});
});

describe("stored messages", () => {
	it("keep their tool results, and never show a call as still running", () => {
		const call = { name: "zone_analysis", arguments: {} };
		const ui = toUIMessage(
			message("a", "assistant", {
				toolCalls: [
					{
						...call,
						id: "done",
						status: "done",
						result: { ...call, id: "done", content: "Z2", display: { z: 2 } },
					},
					{
						...call,
						id: "failed",
						status: "error",
						result: {
							...call,
							id: "failed",
							content: "",
							display: null,
							error: "boom",
						},
					},
					{ ...call, id: "lost", status: "executing" },
				],
			}),
		);

		const calls = getToolCallsFromParts(ui);
		expect(calls.map((c) => c.status)).toEqual(["done", "error", "done"]);
		expect(calls[0].result?.display).toEqual({ z: 2 });
	});

	it("grow in size with the length of a streamed text", () => {
		const short = getContentSize(toUIMessage(message("a", "assistant")));
		const long = getContentSize(
			toUIMessage(message("a", "assistant", { content: "longer" })),
		);
		expect(long).toBeGreaterThan(short);
		expect(getContentSize(undefined)).toBe(0);
	});
});
