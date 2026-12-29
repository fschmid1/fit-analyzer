import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { db } from "../db.js";
import { env } from "../env.js";
import { me } from "./me.js";

const userId = `me-proactive-test-${crypto.randomUUID()}`;
const headers = {
	"x-authentik-username": userId,
	"content-type": "application/json",
};
const originalFetch = globalThis.fetch;
const mutableEnv = env as unknown as Record<string, unknown>;
const originalNtfyHost = env.NTFY_HOST;
const originalNtfyToken = env.NTFY_TOKEN;

beforeAll(() => {
	db.prepare(
		"INSERT INTO user_settings (user_id) VALUES (?) ON CONFLICT(user_id) DO NOTHING",
	).run(userId);
});

afterAll(() => {
	db.prepare("DELETE FROM user_settings WHERE user_id = ?").run(userId);
	db.prepare("DELETE FROM coach_checkins WHERE user_id = ?").run(userId);
	db.prepare("DELETE FROM coach_triggers WHERE user_id = ?").run(userId);
	mutableEnv.NTFY_HOST = originalNtfyHost;
	mutableEnv.NTFY_TOKEN = originalNtfyToken;
	globalThis.fetch = originalFetch;
});

async function getProactive() {
	const res = await me.request("/settings", { headers });
	expect(res.status).toBe(200);
	return ((await res.json()) as { proactive: Record<string, unknown> })
		.proactive;
}

describe("me proactive settings", () => {
	it("validates the whole proactive object before writing any field", async () => {
		const invalidHour = await me.request("/settings", {
			method: "PATCH",
			headers,
			body: JSON.stringify({
				proactive: { enabled: true, quietStart: "24:00" },
			}),
		});
		expect(invalidHour.status).toBe(400);
		expect((await getProactive()).enabled).toBe(false);

		const invalidCap = await me.request("/settings", {
			method: "PATCH",
			headers,
			body: JSON.stringify({
				proactive: { enabled: true, maxPushesPerDay: 6 },
			}),
		});
		expect(invalidCap.status).toBe(400);
		expect((await getProactive()).enabled).toBe(false);

		const invalidTarget = await me.request("/settings", {
			method: "PATCH",
			headers,
			body: JSON.stringify({ proactive: { enabled: true, pushOpens: "ntfy" } }),
		});
		expect(invalidTarget.status).toBe(400);
		expect((await getProactive()).enabled).toBe(false);

		const invalidKind = await me.request("/settings", {
			method: "PATCH",
			headers,
			body: JSON.stringify({
				proactive: { enabled: true, kinds: { readiness: "yes" } },
			}),
		});
		expect(invalidKind.status).toBe(400);
		expect((await getProactive()).enabled).toBe(false);
	});

	it("round-trips valid proactive settings through GET and PATCH", async () => {
		const res = await me.request("/settings", {
			method: "PATCH",
			headers,
			body: JSON.stringify({
				proactive: {
					enabled: true,
					kinds: { readiness: false, missedWorkout: true },
					push: false,
					quietStart: "21:00",
					quietEnd: "06:30",
					maxPushesPerDay: 4,
					pushOpens: "app",
				},
			}),
		});
		expect(res.status).toBe(200);
		const body = (await res.json()) as { proactive: Record<string, unknown> };
		expect(body.proactive).toEqual({
			enabled: true,
			kinds: { rideDebrief: true, readiness: false, missedWorkout: true },
			push: false,
			quietStart: "21:00",
			quietEnd: "06:30",
			maxPushesPerDay: 4,
			pushOpens: "app",
		});
		expect(await getProactive()).toEqual(body.proactive);
	});

	it("requires an ntfy topic for the test push and creates no check-in", async () => {
		await me.request("/settings", {
			method: "PATCH",
			headers,
			body: JSON.stringify({ ntfyTopic: "" }),
		});
		const res = await me.request("/settings/proactive/send-test", {
			method: "POST",
			headers,
		});
		expect(res.status).toBe(400);
		expect(((await res.json()) as { error?: string }).error).toContain(
			"ntfy topic",
		);
		const count = db
			.prepare("SELECT COUNT(*) AS c FROM coach_checkins WHERE user_id = ?")
			.get(userId) as { c: number };
		expect(count.c).toBe(0);
	});

	it("sends a test push immediately, bypassing quiet hours and the daily cap", async () => {
		await me.request("/settings", {
			method: "PATCH",
			headers,
			body: JSON.stringify({
				ntfyTopic: "proactive-test-topic",
				proactive: {
					enabled: true,
					push: true,
					quietStart: "00:00",
					quietEnd: "23:59",
					maxPushesPerDay: 0,
					pushOpens: "app",
				},
			}),
		});
		mutableEnv.NTFY_HOST = "https://ntfy.test";
		mutableEnv.NTFY_TOKEN = undefined;
		const calls: Array<{ url: string; init?: RequestInit }> = [];
		globalThis.fetch = (async (url: string, init?: RequestInit) => {
			calls.push({ url: String(url), init });
			return new Response("", { status: 200 });
		}) as unknown as typeof fetch;

		const res = await me.request("/settings/proactive/send-test", {
			method: "POST",
			headers,
		});
		expect(res.status).toBe(200);
		expect(await res.json()).toEqual({ ok: true });
		expect(calls).toHaveLength(1);
		expect(calls[0]?.url).toBe("https://ntfy.test/proactive-test-topic");
		const sent = new Headers(calls[0]?.init?.headers);
		expect(sent.get("Title")).toBeTruthy();
		expect(sent.get("Click")).toBe("fitanalyzer://inbox");
		const count = db
			.prepare("SELECT COUNT(*) AS c FROM coach_checkins WHERE user_id = ?")
			.get(userId) as { c: number };
		expect(count.c).toBe(0);
	});
});
