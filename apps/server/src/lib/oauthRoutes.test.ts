import {
	afterEach,
	beforeAll,
	beforeEach,
	describe,
	expect,
	it,
	mock,
	spyOn,
} from "bun:test";
import { tmpdir } from "node:os";
import type { Hono } from "hono";

const USER = { "X-authentik-username": "u1" };
const realFetch = globalThis.fetch;
let strava: Hono;
let wahoo: Hono;
let google: Hono;
let logged: string;

beforeAll(async () => {
	// `env` and `db` read these at import time.
	process.env.DB_PATH = `${tmpdir()}/oauth-routes-test-${crypto.randomUUID()}.db`;
	for (const name of ["STRAVA", "WAHOO", "GOOGLE"]) {
		process.env[`${name}_CLIENT_ID`] = "cid";
		process.env[`${name}_CLIENT_SECRET`] = "secret";
		process.env[`${name}_REDIRECT_URI`] = `https://app.test/${name}/callback`;
	}
	({ strava } = await import("../routes/strava.js"));
	({ wahoo } = await import("../routes/wahoo.js"));
	({ google } = await import("../routes/google.js"));
});

beforeEach(() => {
	logged = "";
	for (const level of ["log", "warn", "error"] as const) {
		spyOn(console, level).mockImplementation((...args) => {
			logged += `${args.map(String).join(" ")}\n`;
		});
	}
});

afterEach(() => {
	mock.restore();
	globalThis.fetch = realFetch;
});

function respond(handler: (url: string) => unknown) {
	globalThis.fetch = mock(async (url: string) =>
		Response.json(handler(url)),
	) as unknown as typeof fetch;
}

/** Run connect + callback; returns the authorize URL and final redirect. */
async function connect(app: Hono, connectQuery = "", callbackQuery = "") {
	const started = await app.request(`/connect${connectQuery}`, {
		headers: USER,
	});
	const authorize = new URL(started.headers.get("location") ?? "");
	const state = authorize.searchParams.get("state");
	const done = await app.request(
		`/callback?code=secret-code&state=${state}${callbackQuery}`,
	);
	expect(logged).not.toContain("secret-code");
	expect(logged).not.toContain(state);
	return { authorize, location: done.headers.get("location") };
}

const status = async (app: Hono) =>
	(await app.request("/status", { headers: USER })).json();

describe("OAuth routes", () => {
	it("Strava: forces approval on reauthorize and falls back to the redirect scope", async () => {
		respond(() => ({
			access_token: "a",
			refresh_token: "r",
			expires_at: 9e9,
			athlete: { id: 7 },
		}));
		const { authorize, location } = await connect(
			strava,
			"?reauthorize=1",
			"&scope=read,activity:write",
		);
		expect(authorize.searchParams.get("approval_prompt")).toBe("force");
		expect(location).toBe("/settings?strava=connected");
		expect(await status(strava)).toEqual({
			connected: true,
			athleteId: 7,
			scope: "read,activity:write",
			canWrite: true,
		});
		await strava.request("/disconnect", { method: "DELETE", headers: USER });
		expect(await status(strava)).toEqual({ connected: false });
	});

	it("Wahoo: needs a user id and keeps the webhook flag on reconnect", async () => {
		const token = { access_token: "a", refresh_token: "r", expires_in: 7200 };
		respond((url) => (url.endsWith("/v1/user") ? {} : token));
		expect((await connect(wahoo)).location).toBe("/settings?wahoo=error");
		expect(await status(wahoo)).toEqual({ connected: false });

		respond((url) => (url.endsWith("/v1/user") ? { id: 9 } : token));
		await connect(wahoo);
		const { setWahooWebhookEnabled } = await import("./wahooConnection.js");
		setWahooWebhookEnabled("u1", true);
		expect((await connect(wahoo)).location).toBe("/settings?wahoo=connected");
		expect(await status(wahoo)).toMatchObject({
			wahooUserId: 9,
			webhookEnabled: true,
		});
	});

	it("Google: requires a timezone and a refresh token, then stores the calendar", async () => {
		const refused = await google.request("/connect?tz=nope", { headers: USER });
		expect(refused.status).toBe(400);

		let refreshToken = "";
		respond((url) =>
			url.includes("oauth2.googleapis.com")
				? {
						access_token: "a",
						refresh_token: refreshToken,
						expires_in: 3600,
					}
				: { items: [{ id: "cal-1", summary: "Training" }] },
		);
		const tz = "?tz=Europe/Zurich";
		expect((await connect(google, tz)).location).toBe("/settings?google=error");
		refreshToken = "r";
		expect((await connect(google, tz)).location).toBe(
			"/settings?google=connected",
		);
		expect(await status(google)).toMatchObject({
			connected: true,
			calendarId: "cal-1",
			timezone: "Europe/Zurich",
		});
	});

	it("rejects a replayed or foreign state", async () => {
		const res = await strava.request("/callback?code=x&state=unknown");
		expect(res.headers.get("location")).toBe("/settings?strava=error");
	});
});
