import type { TrainerMessage } from "@fit-analyzer/shared";
import { describe, expect, it } from "bun:test";
import { toModelHistory } from "./threadModelHistory.js";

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

describe("toModelHistory", () => {
	it("drops the oldest whole turns of a thread that is too long", () => {
		const long = "x".repeat(400);
		const thread = [
			message("q1", "user"),
			message("a1", "assistant", { content: long }),
			message("q2", "user"),
			message("a2", "assistant"),
			message("q3", "user"),
		];
		const contents = (maxTokens?: number) =>
			toModelHistory(thread, "q3", maxTokens).map((m) => m.content);

		expect(contents()).toEqual(["q1", long, "q2", "a2", "q3"]);
		expect(contents(50)).toEqual(["q2", "a2", "q3"]);
		expect(contents(0)).toEqual(["q3"]);
	});

	it("leaves out the blank text of a stopped run", () => {
		const history = toModelHistory(
			[
				message("q1", "user"),
				message("a1", "assistant", { content: "\n\n" }),
				message("q2", "user"),
			],
			"q2",
		);
		expect(history.map((m) => m.content)).toEqual(["q1", "q2"]);
	});

	it("puts a result after every tool call, then the reply", () => {
		const call = { name: "zones", arguments: { days: 7 } };
		const reply = message("a1", "assistant", {
			toolCalls: [
				{
					...call,
					id: "t1",
					status: "done",
					result: { ...call, id: "t1", content: "Z2", display: { big: 1 } },
				},
				{
					...call,
					id: "t2",
					status: "error",
					result: { ...call, id: "t2", content: "", display: null, error: "x" },
				},
			],
		});

		const history = toModelHistory(
			[message("q1", "user"), reply, message("q2", "user")],
			"q2",
		);

		expect(history.map((m) => [m.role, m.content, m.toolCallId])).toEqual([
			["user", "q1", undefined],
			["assistant", "", undefined],
			["tool", "Z2", "t1"],
			["tool", "Error: x", "t2"],
			["assistant", "a1", undefined],
			["user", "q2", undefined],
		]);
		expect(history[1].toolCalls?.map((c) => [c.id, c.function])).toEqual([
			["t1", { name: "zones", arguments: '{"days":7}' }],
			["t2", { name: "zones", arguments: '{"days":7}' }],
		]);
	});

	it("carries attachments and ends with the question", () => {
		const attachment = {
			id: "att",
			kind: "image" as const,
			name: "a.png",
			bytes: 1,
			width: 1,
			height: 1,
			mediaType: "image/png",
		};
		const history = toModelHistory(
			[
				message("q1", "user", { attachments: [attachment] }),
				message("later", "assistant"),
			],
			"q1",
		);

		expect(history).toEqual([
			{
				role: "user",
				content: [
					{ type: "text", content: "q1" },
					{
						type: "image",
						source: { type: "url", value: "/api/trainer/attachments/att" },
					},
				],
			},
		]);
	});
});
