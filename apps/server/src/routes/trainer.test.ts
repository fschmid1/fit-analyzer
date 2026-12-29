import type { TrainerChatHistory, TrainerThread } from "@fit-analyzer/shared";
import { afterAll, beforeEach, describe, expect, it } from "bun:test";
import { tmpdir } from "node:os";

const DB_PATH = `${tmpdir()}/trainer-route-test-${crypto.randomUUID()}.db`;
process.env.DB_PATH = DB_PATH;
process.env.OPENROUTER_KEY = "test-key";

// Imported after the environment is set: the shared db opens at import time.
const { db } = await import("../db.js");
const { trainer } = await import("./trainer.js");

const realFetch = globalThis.fetch;
const encoder = new TextEncoder();

/** One provider reply under the test's control. */
interface ProviderCall {
	messages: Array<Record<string, unknown>>;
	say(text: string): void;
	finish(): void;
}

let providerCalls: ProviderCall[] = [];

function stubProvider() {
	providerCalls = [];
	globalThis.fetch = (async (
		input: string | URL | Request,
		init?: RequestInit,
	) => {
		const url = String(input instanceof Request ? input.url : input);
		if (!url.includes("/chat/completions")) {
			return Response.json({}, { status: 404 });
		}
		const body = new ReadableStream<Uint8Array>({
			start(controller) {
				const send = (data: unknown) =>
					controller.enqueue(
						encoder.encode(`data: ${JSON.stringify(data)}\n\n`),
					);
				init?.signal?.addEventListener("abort", () =>
					controller.error(new DOMException("Aborted", "AbortError")),
				);
				providerCalls.push({
					messages: JSON.parse(String(init?.body)).messages,
					say: (text) => send({ choices: [{ delta: { content: text } }] }),
					finish: () => {
						send({ choices: [{ delta: {}, finish_reason: "stop" }] });
						controller.enqueue(encoder.encode("data: [DONE]\n\n"));
						controller.close();
					},
				});
			},
		});
		return new Response(body);
	}) as typeof fetch;
}

function call(
	user: string,
	method: string,
	path: string,
	body?: unknown,
): Promise<Response> {
	return Promise.resolve(
		trainer.request(path, {
			method,
			headers: {
				"x-authentik-username": user,
				"content-type": "application/json",
			},
			body: body === undefined ? undefined : JSON.stringify(body),
		}),
	);
}

async function createThread(user = "user-a"): Promise<TrainerThread> {
	const res = await call(user, "POST", "/threads/general", { name: "T" });
	return ((await res.json()) as { thread: TrainerThread }).thread;
}

async function history(threadId: string): Promise<TrainerChatHistory> {
	const res = await call("user-a", "GET", `/history/${threadId}`);
	expect(res.status).toBe(200);
	return (await res.json()) as TrainerChatHistory;
}

async function ids(threadId: string): Promise<string[]> {
	return (await history(threadId)).messages.map((m) => m.id);
}

function append(user: string, threadId: string, messageIds: string[]) {
	return call(user, "POST", `/history/${threadId}/messages`, {
		messages: messageIds.map((id) => ({
			id,
			role: id.startsWith("q") ? "user" : "assistant",
			content: id,
		})),
	});
}

function ask(threadId: string, questionId: string, streamId: string) {
	return call("user-a", "POST", "/chat", {
		threadId,
		streamId,
		messages: [
			{
				id: questionId,
				role: "user",
				parts: [{ type: "text", content: questionId }],
				createdAt: new Date().toISOString(),
			},
		],
	});
}

async function until(condition: () => boolean | Promise<boolean>) {
	for (let i = 0; i < 200; i++) {
		if (await condition()) return;
		await Bun.sleep(5);
	}
	throw new Error("Condition not met in time");
}

/** Message id the watching client renders the reply under. */
function streamedReplyId(sse: string): string | undefined {
	return /"type":"TEXT_MESSAGE_START","messageId":"([^"]+)"/.exec(sse)?.[1];
}

const uid = (prefix: string) => `${prefix}-${crypto.randomUUID()}`;

beforeEach(stubProvider);

afterAll(async () => {
	globalThis.fetch = realFetch;
	db.close();
	for (const suffix of ["", "-wal", "-shm"]) {
		await Bun.file(`${DB_PATH}${suffix}`)
			.delete()
			.catch(() => {});
	}
});

describe("appending to a thread", () => {
	it("adds to a long thread without touching what is stored", async () => {
		const thread = await createThread();
		const before = Array.from({ length: 30 }, (_, i) =>
			uid(i % 2 === 0 ? "q" : "a"),
		);
		await append("user-a", thread.id, before);
		const added = [uid("q"), uid("a")];

		const res = await append("user-a", thread.id, added);

		expect(res.status).toBe(200);
		const page = await history(thread.id);
		expect(page.total).toBe(32);
		expect(page.messages.slice(-2).map((m) => m.id)).toEqual(added);
	});

	it("rejects malformed messages and ids used in another thread", async () => {
		const thread = await createThread();
		const other = await createThread("user-b");
		const taken = uid("q");
		await append("user-b", other.id, [taken]);

		const malformed = await call(
			"user-a",
			"POST",
			`/history/${thread.id}/messages`,
			{ messages: [{ id: "x", role: "system", content: "" }] },
		);
		expect(malformed.status).toBe(400);
		expect((await append("user-a", thread.id, [taken])).status).toBe(409);
		expect((await ask(thread.id, taken, uid("s"))).status).toBe(409);
	});
});

describe("ownership", () => {
	it("answers 404 for another user's thread and leaves it intact", async () => {
		const thread = await createThread();
		const [q, a] = [uid("q"), uid("a")];
		await append("user-a", thread.id, [q, a]);

		const attempts: Array<[string, string, unknown?]> = [
			["GET", `/history/${thread.id}`],
			["POST", `/history/${thread.id}/messages`, { messages: [] }],
			["DELETE", `/history/${thread.id}/after/${q}`],
			["DELETE", `/history/${thread.id}/messages/${q}`],
			["PATCH", `/threads/${thread.id}`, { name: "Hacked" }],
			["POST", `/compact/${thread.id}`],
			["POST", `/fork/${thread.id}`],
			["GET", `/export/${thread.id}`],
			["POST", "/chat", { threadId: thread.id, messages: [] }],
		];
		for (const [method, path, body] of attempts) {
			const res = await call("user-b", method, path, body);
			expect([method, path, res.status]).toEqual([method, path, 404]);
		}
		await call("user-b", "DELETE", `/threads/${thread.id}`);

		expect(await ids(thread.id)).toEqual([q, a]);
	});
});

describe("forking", () => {
	it("reports the copied messages and their size", async () => {
		const thread = await createThread();
		await append("user-a", thread.id, [uid("q"), uid("a")]);

		const res = await call("user-a", "POST", `/fork/${thread.id}`);
		const { thread: fork } = (await res.json()) as { thread: TrainerThread };

		expect(fork.messageCount).toBe(2);
		expect(fork.contextTokens).toBeGreaterThan(0);
	});
});

describe("coach runs", () => {
	it("stores both turns under the ids the client renders", async () => {
		const thread = await createThread();
		const q = uid("q");
		const response = await ask(thread.id, q, uid("s"));
		await until(() => providerCalls.length === 1);
		providerCalls[0].say("Nice ride.");
		providerCalls[0].finish();

		const replyId = streamedReplyId(await response.text());

		expect(replyId).toBeDefined();
		expect(await ids(thread.id)).toEqual([q, replyId as string]);
	});

	it("regenerates the last answer in place", async () => {
		const thread = await createThread();
		const [q, a] = [uid("q"), uid("a")];
		await append("user-a", thread.id, [q, a]);

		const cut = await call(
			"user-a",
			"DELETE",
			`/history/${thread.id}/after/${q}`,
		);
		expect(await cut.json()).toEqual({ deleted: 1 });
		const response = await ask(thread.id, q, uid("s"));
		await until(() => providerCalls.length === 1);
		providerCalls[0].say("Second try.");
		providerCalls[0].finish();
		const replyId = streamedReplyId(await response.text());

		expect(await ids(thread.id)).toEqual([q, replyId as string]);
	});

	it("keeps the partial reply of a stopped run", async () => {
		const thread = await createThread();
		const [q, s] = [uid("q"), uid("s")];
		const response = await ask(thread.id, q, s);
		await until(() => providerCalls.length === 1);
		providerCalls[0].say("Your power was");
		const reader = response.body?.getReader();
		let seen = "";
		while (!seen.includes("Your power was")) {
			const { value } = (await reader?.read()) ?? {};
			seen +=
				typeof value === "string" ? value : new TextDecoder().decode(value);
		}

		await call("user-a", "DELETE", `/chat/${s}`);
		await until(async () => (await history(thread.id)).total === 2);

		expect((await history(thread.id)).messages[1]).toMatchObject({
			id: streamedReplyId(seen),
			content: "Your power was",
		});
	});

	it("does not let a superseded run write into a truncated thread", async () => {
		const thread = await createThread();
		const [q, s] = [uid("q"), uid("s")];
		await ask(thread.id, q, s);
		await until(() => providerCalls.length === 1);
		providerCalls[0].say("Stale answer");
		await Bun.sleep(10);

		await call("user-a", "DELETE", `/history/${thread.id}/after/${q}`);
		await until(async () => (await history(thread.id)).activeStreamId === null);
		await Bun.sleep(10);

		expect(await ids(thread.id)).toEqual([q]);
	});

	it("gives the model the stored thread, with the results of its tools", async () => {
		const thread = await createThread();
		const [q1, a1, q2] = [uid("q"), uid("a"), uid("q")];
		await append("user-a", thread.id, [q1]);
		const call1 = { id: uid("t"), name: "get_activity", arguments: {} };
		await call("user-a", "POST", `/history/${thread.id}/messages`, {
			messages: [
				{
					id: a1,
					role: "assistant",
					content: "Easy ride.",
					toolCalls: [
						{
							...call1,
							status: "done",
							result: { ...call1, content: "180 W", display: null },
						},
					],
				},
			],
		});

		// The client sends the new question alone.
		await ask(thread.id, q2, uid("s"));
		await until(() => providerCalls.length === 1);
		providerCalls[0].finish();

		const sent = providerCalls[0].messages.filter((m) => m.role !== "system");
		expect(sent.map((m) => [m.role, m.content])).toEqual([
			["user", q1],
			["assistant", ""],
			["tool", "180 W"],
			["assistant", "Easy ride."],
			["user", q2],
		]);
		expect(sent[2].tool_call_id).toBe(call1.id);
	});

	it("can be watched and stopped while its prompt is being prepared", async () => {
		const thread = await createThread();
		const [q, s] = [uid("q"), uid("s")];
		const asked = ask(thread.id, q, s);
		// Only the request body has been read by now.
		await until(async () => (await history(thread.id)).activeStreamId === s);
		const watched = await call("user-a", "GET", `/chat/${s}`);
		const foreign = await call("user-b", "DELETE", `/chat/${s}`);
		const stopped = await call("user-a", "DELETE", `/chat/${s}`);

		expect(watched.status).toBe(200);
		expect(foreign.status).toBe(404);
		expect(await stopped.json()).toEqual({ cancelled: true });
		expect((await history(thread.id)).activeStreamId).toBeNull();
		await (await asked).text();
		expect(await watched.text()).not.toContain("TEXT_MESSAGE_CONTENT");
		expect(await ids(thread.id)).toEqual([q]);
	});

	it("returns the thread itself with its history", async () => {
		const res = await call("user-a", "POST", "/threads/some-ride", {
			name: "Ride",
		});
		const { thread } = (await res.json()) as { thread: TrainerThread };

		expect((await history(thread.id)).thread).toMatchObject({
			id: thread.id,
			name: "Ride",
			activityId: "some-ride",
			coachModel: null,
		});
	});

	it("keeps the question when the run cannot start", async () => {
		const thread = await createThread();
		db.prepare("UPDATE trainer_chats SET coach_model = NULL WHERE id = ?").run(
			thread.id,
		);
		const { env } = await import("../env.js");
		const key = env.OPENROUTER_KEY;
		Object.defineProperty(env, "OPENROUTER_KEY", {
			value: undefined,
			configurable: true,
			writable: true,
		});
		const q = uid("q");
		try {
			const response = await ask(thread.id, q, uid("s"));
			expect(await response.text()).toContain(
				"OPENROUTER_KEY is not configured",
			);
		} finally {
			Object.defineProperty(env, "OPENROUTER_KEY", {
				value: key,
				configurable: true,
				writable: true,
			});
		}
		expect(await ids(thread.id)).toEqual([q]);
	});

	describe("the analysis of a ride", () => {
		function addRide(): string {
			const id = uid("ride");
			db.run(
				`INSERT INTO activities (id, date, summary, records, laps, user_id, analysis, analysis_status)
				 VALUES (?, '2020-01-01', ?, '[]', '[]', 'user-a', 'The old report', 'done')`,
				[id, JSON.stringify({ date: "2020-01-01", totalTimerTime: 60 })],
			);
			return id;
		}

		it("attaches to a running one without starting another", async () => {
			const ride = addRide();
			const idle = await call("user-a", "GET", `/analyze/${ride}`);
			expect(idle.status).toBe(404);
			expect(providerCalls).toHaveLength(0);

			const started = await call(
				"user-a",
				"POST",
				`/analyze/${ride}?regenerate=true`,
			);
			await until(() => providerCalls.length === 1);
			const foreign = await call("user-b", "GET", `/analyze/${ride}`);
			expect(foreign.status).toBe(404);
			const watched = await call("user-a", "GET", `/analyze/${ride}`);
			expect(watched.status).toBe(200);

			providerCalls[0]?.say("## New report");
			providerCalls[0]?.finish();
			expect(await watched.text()).toBe(await started.text());
			await until(
				async () =>
					(await call("user-a", "GET", `/analyze/${ride}`)).status === 404,
			);
			expect(providerCalls).toHaveLength(1);
		});

		it("stops a running one and keeps the previous report", async () => {
			const ride = addRide();
			const path = `/analyze/${ride}`;
			const started = await call("user-a", "POST", `${path}?regenerate=true`);
			await until(() => providerCalls.length === 1);

			expect((await call("user-b", "DELETE", path)).status).toBe(404);
			const stopped = await call("user-a", "DELETE", path);
			expect(await stopped.json()).toEqual({ cancelled: true });
			const stream = await started.text();
			expect(stream.endsWith("data: [DONE]\n\n")).toBe(true);
			expect(stream).not.toMatch(/RUN_(FINISHED|ERROR)/);
			const report = () =>
				db
					.query<{ analysis: string; analysis_status: string }, [string]>(
						"SELECT analysis, analysis_status FROM activities WHERE id = ?",
					)
					.get(ride);
			await until(() => report()?.analysis_status !== "running");
			expect(report()).toEqual({
				analysis: "The old report",
				analysis_status: "done",
			});
			expect((await call("user-a", "DELETE", path)).status).toBe(404);
		});
	});
});
