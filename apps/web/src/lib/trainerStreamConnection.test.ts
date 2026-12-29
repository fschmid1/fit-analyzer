import type { StreamChunk } from "@tanstack/ai";
import { ChatClient } from "@tanstack/ai-client";
import { afterEach, describe, expect, it } from "bun:test";
import {
	createChunkQueue,
	createTrainerStreamConnection,
	followRun,
} from "./trainerStreamConnection";

const encoder = new TextEncoder();

function text(delta: string): StreamChunk {
	return {
		type: "TEXT_MESSAGE_CONTENT",
		messageId: "m",
		delta,
		timestamp: 0,
	};
}

const finished: StreamChunk = {
	type: "RUN_FINISHED",
	runId: "r",
	finishReason: "stop",
	timestamp: 0,
};

/** A connection that delivers `events`, then ends or breaks. */
function connection(
	events: Array<StreamChunk | "[DONE]">,
	end: "close" | "break" = "close",
): ReadableStream<Uint8Array> {
	const pending = events.map((event) =>
		encoder.encode(
			`data: ${typeof event === "string" ? event : JSON.stringify(event)}\n\n`,
		),
	);
	return new ReadableStream({
		pull(controller) {
			const next = pending.shift();
			if (next) controller.enqueue(next);
			else if (end === "close") controller.close();
			else controller.error(new TypeError("Load failed"));
		},
	});
}

async function follow(
	connections: Array<ReadableStream<Uint8Array>>,
	attach = false,
) {
	const attached: boolean[] = [];
	const chunks: StreamChunk[] = [];
	const remaining = [...connections];
	await followRun(
		async (attachOnly) => {
			attached.push(attachOnly);
			const next = remaining.shift();
			if (!next) throw new TypeError("offline");
			return next;
		},
		(chunk) => chunks.push(chunk as StreamChunk),
		{ attach, delaysMs: [0, 0, 0] },
	);
	return { attached, chunks };
}

describe("followRun", () => {
	it("reattaches after a dropped connection without repeating chunks", async () => {
		const { attached, chunks } = await follow([
			connection([text("a"), text("b")], "break"),
			connection([text("a"), text("b"), text("c"), finished, "[DONE]"]),
		]);

		expect(attached).toEqual([false, true]);
		expect(chunks).toEqual([text("a"), text("b"), text("c"), finished]);
	});

	it("ends a run that was stopped elsewhere with a terminal event", async () => {
		const { chunks } = await follow([
			connection([text("a")]),
			connection([text("a")]),
		]);

		expect(chunks.map((c) => c.type)).toEqual([
			"TEXT_MESSAGE_CONTENT",
			"RUN_FINISHED",
		]);
	});

	it("ends a stopped run at once when the server marks it as over", async () => {
		const { attached, chunks } = await follow([
			connection([text("a"), "[DONE]"]),
		]);

		expect(attached).toEqual([false]);
		expect(chunks.map((c) => c.type)).toEqual([
			"TEXT_MESSAGE_CONTENT",
			"RUN_FINISHED",
		]);
	});

	it("gives up when the server stays unreachable", async () => {
		await expect(follow([connection([text("a")], "break")])).rejects.toThrow(
			"Lost the connection",
		);
	});

	it("attaches instead of posting when the run is already going", async () => {
		const { attached } = await follow([connection([finished, "[DONE]"])], true);
		expect(attached).toEqual([true]);
	});
});

describe("createChunkQueue", () => {
	async function drain(queue: ReturnType<typeof createChunkQueue>) {
		const chunks: unknown[] = [];
		for await (const chunk of queue.subscribe()) chunks.push(chunk);
		return chunks;
	}

	it("joins waiting deltas and ignores cumulative content", async () => {
		const queue = createChunkQueue();
		queue.push({ ...text("Hel"), content: "Hel" } as StreamChunk);
		queue.push({ ...text("lo"), content: "Hello" } as StreamChunk);
		queue.push(finished);
		queue.close();

		expect(await drain(queue)).toEqual([
			{ ...text("Hello"), content: undefined },
			finished,
		]);
	});

	it("keeps deltas on either side of another chunk apart", async () => {
		const queue = createChunkQueue();
		const tool: StreamChunk = {
			type: "TOOL_CALL_START",
			toolCallId: "t",
			toolName: "x",
			timestamp: 0,
		};
		for (const chunk of [text("a"), tool, text("b")]) queue.push(chunk);
		queue.close();

		expect(await drain(queue)).toEqual([text("a"), tool, text("b")]);
	});
});

describe("chat client over the connection", () => {
	const realFetch = globalThis.fetch;
	afterEach(() => {
		globalThis.fetch = realFetch;
	});

	function setup(
		respond: (
			method: string,
			url: string,
			signal?: AbortSignal,
		) => ReadableStream<Uint8Array>,
	) {
		const requests: Array<[string, string]> = [];
		globalThis.fetch = (async (url: string, init?: RequestInit) => {
			const method = init?.method ?? "GET";
			requests.push([method, url]);
			if (method === "DELETE") return Response.json({ cancelled: true });
			return new Response(respond(method, url, init?.signal ?? undefined));
		}) as typeof fetch;
		const connection = createTrainerStreamConnection("thread");
		return {
			connection,
			requests,
			client: (
				initial: ConstructorParameters<
					typeof ChatClient
				>[0]["initialMessages"] = [],
			) => new ChatClient({ connection, initialMessages: initial }),
		};
	}

	const start: StreamChunk = {
		type: "TEXT_MESSAGE_START",
		messageId: "m",
		role: "assistant",
		timestamp: 0,
	};
	const question = {
		id: "q",
		role: "user" as const,
		parts: [{ type: "text" as const, content: "Why?" }],
	};

	it("shows a reply under the server's message id and becomes ready", async () => {
		const { client } = setup(() =>
			connection([start, text("Hel"), text("lo"), finished, "[DONE]"]),
		);
		const chat = client();
		await chat.sendMessage("Why?");

		expect(chat.getMessages().map((m) => m.role)).toEqual([
			"user",
			"assistant",
		]);
		expect(chat.getMessages()[1]).toMatchObject({
			id: "m",
			parts: [{ type: "text", content: "Hello" }],
		});
		expect(chat.getIsLoading()).toBe(false);
	});

	it("sends only the question; the server has the rest", async () => {
		const { client } = setup(() => connection([start, finished, "[DONE]"]));
		const respond = globalThis.fetch;
		let sent: Array<{ id: string }> = [];
		globalThis.fetch = ((url: string, init?: RequestInit) => {
			sent = JSON.parse(String(init?.body)).messages;
			return respond(url, init);
		}) as typeof fetch;
		await client([
			{ ...question, id: "q0" },
			{ ...question, id: "a0", role: "assistant" },
			question,
		]).reload();

		expect(sent.map((m) => m.id)).toEqual(["q"]);
	});

	it("watches the run when the connection of the question itself fails", async () => {
		const { client, requests } = setup((method) => {
			if (method === "POST") throw new TypeError("Load failed");
			return connection([start, text("Hello"), finished, "[DONE]"]);
		});
		const chat = client();
		await chat.sendMessage("Why?");

		expect(requests.map(([method]) => method)).toEqual(["POST", "GET"]);
		expect(chat.getError()).toBeUndefined();
		expect(chat.getMessages()[1]).toMatchObject({ id: "m" });
	});

	it("does not attach after an HTTP error or a stop by the athlete", async () => {
		const { client, requests } = setup(() => connection([]));
		globalThis.fetch = (async (_url: string, init?: RequestInit) => {
			requests.push([init?.method ?? "GET", ""]);
			return Response.json({ error: "Id in use" }, { status: 409 });
		}) as typeof fetch;
		const refused = client();
		await refused.sendMessage("Why?");
		expect(refused.getError()?.message).toBe("Id in use");

		globalThis.fetch = ((_url: string, init?: RequestInit) => {
			requests.push([init?.method ?? "GET", ""]);
			return new Promise((_resolve, reject) =>
				init?.signal?.addEventListener("abort", () =>
					reject(new DOMException("Aborted", "AbortError")),
				),
			);
		}) as typeof fetch;
		const stopped = client();
		const sending = stopped.sendMessage("Why?");
		await Bun.sleep(5);
		stopped.stop();
		await sending;

		expect(requests.map(([method]) => method)).toEqual(["POST", "POST"]);
	});

	it("attaches to a running reply and leaves the question in place", async () => {
		const {
			connection: adapter,
			requests,
			client,
		} = setup(() => connection([start, text("Hello"), finished, "[DONE]"]));
		const chat = client([question]);
		adapter.attachNext("stream-1");
		await chat.reload();

		expect(requests).toEqual([["GET", "/api/trainer/chat/stream-1"]]);
		expect(chat.getMessages().map((m) => m.id)).toEqual(["q", "m"]);
	});

	it("does not leak a stopped reply into the retried one", async () => {
		let call = 0;
		const {
			connection: adapter,
			requests,
			client,
		} = setup((_method, _url, signal) => {
			call++;
			return call === 1
				? new ReadableStream({
						start(controller) {
							signal?.addEventListener("abort", () =>
								controller.error(new DOMException("Aborted", "AbortError")),
							);
							for (const chunk of [start, text("stale")])
								controller.enqueue(
									encoder.encode(`data: ${JSON.stringify(chunk)}\n\n`),
								);
						},
					})
				: connection([
						{ ...start, messageId: "m2" } as StreamChunk,
						{ ...text("fresh"), messageId: "m2" } as StreamChunk,
						finished,
						"[DONE]",
					]);
		});
		const chat = client([question]);
		const first = chat.reload();
		await Bun.sleep(5);
		await Promise.all([adapter.cancelRun(), chat.stop()]);
		await first;
		chat.setMessagesManually([question]);
		await chat.reload();

		expect(requests.map(([method]) => method)).toEqual([
			"POST",
			"DELETE",
			"POST",
		]);
		expect(chat.getMessages().map((m) => m.id)).toEqual(["q", "m2"]);
		expect(chat.getIsLoading()).toBe(false);
	});
});
