import "./testAppDb.js";
import {
	afterAll,
	beforeAll,
	beforeEach,
	describe,
	expect,
	it,
	spyOn,
} from "bun:test";
import { Hono } from "hono";
import { type JWTPayload, SignJWT, exportJWK, generateKeyPair } from "jose";
import { getUserId } from "./getUserId.js";
import { createOidcVerifier } from "./oidcAuth.js";
import {
	createTokenApp,
	readOidcConfig,
	startTokenListener,
} from "./tokenListener.js";

const { me } = await import("../routes/me.js");

const AUDIENCE = "ios-client";
const signing = await generateKeyPair("RS256", { extractable: true });
const rotated = await generateKeyPair("RS256", { extractable: true });
const foreign = await generateKeyPair("RS256");

let idp: ReturnType<typeof Bun.serve>;
let issuer: string;
let down = false;
let jwksDown = false;
let publishedIssuer: string | null = null;
let discoveryHits = 0;
let jwksHits = 0;

const api = new Hono();
api.route("/api/me", me);
api.get("/api/whoami", (c) => c.json({ user: getUserId(c) }));
api.post("/api/echo", async (c) => c.text(await c.req.text()));
api.get("/api/public-webhook", (c) => c.text("reached"));
api.get("/index.html", (c) => c.text("web app"));

const logs = [
	spyOn(console, "error").mockImplementation(() => {}),
	spyOn(console, "warn").mockImplementation(() => {}),
];

beforeAll(async () => {
	const publicKey = async (key: CryptoKey, kid: string) => ({
		...(await exportJWK(key)),
		kid,
		alg: "RS256",
		use: "sig",
	});
	const keys = [
		await publicKey(signing.publicKey, "current"),
		await publicKey(rotated.publicKey, "rotated"),
	];
	idp = Bun.serve({
		port: 0,
		fetch(request) {
			const { pathname } = new URL(request.url);
			if (down) return new Response("down", { status: 502 });
			if (pathname === "/app/.well-known/openid-configuration") {
				discoveryHits++;
				return Response.json({
					issuer: publishedIssuer ?? issuer,
					jwks_uri: `${issuer}jwks/`,
				});
			}
			if (pathname === "/app/jwks/") {
				jwksHits++;
				if (jwksDown) return new Response("down", { status: 502 });
				return Response.json({ keys });
			}
			return new Response("not found", { status: 404 });
		},
	});
	issuer = `http://localhost:${idp.port}/app/`;
});

afterAll(() => {
	idp.stop(true);
	for (const log of logs) log.mockRestore();
});

beforeEach(() => {
	down = false;
	jwksDown = false;
	publishedIssuer = null;
	discoveryHits = 0;
	jwksHits = 0;
});

const now = () => Math.floor(Date.now() / 1000);

function sign(
	claims: JWTPayload = {},
	{ key = signing.privateKey, kid = "current" } = {},
) {
	return new SignJWT({
		iss: issuer,
		aud: AUDIENCE,
		exp: now() + 300,
		preferred_username: "rider",
		...claims,
	})
		.setProtectedHeader({ alg: "RS256", kid })
		.sign(key);
}

function tokenApp() {
	return createTokenApp(
		api,
		createOidcVerifier({ issuer, audience: AUDIENCE }),
	);
}

function get(
	path: string,
	headers: Record<string, string> = {},
	app = tokenApp(),
) {
	return app.request(path, { headers });
}

const bearer = (token: string) => ({ authorization: `Bearer ${token}` });

async function expectRejected(token: string, reason: string) {
	const res = await get("/api/whoami", bearer(token));
	expect(res.status).toBe(401);
	expect(((await res.json()) as { error: string }).error).toContain(reason);
}

describe("token listener: spoofed proxy headers", () => {
	const spoofed = {
		"x-authentik-username": "victim",
		"x-authentik-email": "victim@example.com",
		"x-authentik-name": "Victim",
	};

	it("rejects them without a token", async () => {
		for (const path of ["/api/whoami", "/api/me"]) {
			expect((await get(path, spoofed)).status).toBe(401);
		}
	});

	it("rejects them next to an invalid token", async () => {
		const token = await sign({}, { key: foreign.privateKey });
		const res = await get("/api/whoami", { ...spoofed, ...bearer(token) });
		expect(res.status).toBe(401);
	});

	it("uses the token's identity, not theirs", async () => {
		const headers = { ...spoofed, ...bearer(await sign()) };
		expect(await (await get("/api/whoami", headers)).json()).toEqual({
			user: "rider",
		});
		expect(await (await get("/api/me", headers)).json()).toEqual({
			username: "rider",
			email: "",
			name: "",
		});
	});
});

describe("token listener: tokens", () => {
	it("accepts a valid token and passes the request body through", async () => {
		const res = await tokenApp().request("/api/echo", {
			method: "POST",
			headers: bearer(await sign()),
			body: "ride",
		});
		expect(await res.text()).toBe("ride");
	});

	it("exposes the token's profile claims on /api/me", async () => {
		const token = await sign({ email: "r@example.com", name: "Rider" });
		expect(await (await get("/api/me", bearer(token))).json()).toEqual({
			username: "rider",
			email: "r@example.com",
			name: "Rider",
		});
	});

	it("rejects a foreign signature", async () => {
		await expectRejected(
			await sign({}, { key: foreign.privateKey }),
			"signature",
		);
	});

	it("rejects an unknown key id", async () => {
		await expectRejected(await sign({}, { kid: "other" }), "no applicable key");
	});

	it("rejects another issuer", async () => {
		await expectRejected(await sign({ iss: "https://evil.example/" }), "iss");
	});

	it("rejects another audience", async () => {
		await expectRejected(await sign({ aud: "another-app" }), "aud");
	});

	it("rejects an expired token", async () => {
		await expectRejected(await sign({ exp: now() - 120 }), "exp");
	});

	it("rejects a token without an expiry", async () => {
		await expectRejected(await sign({ exp: undefined }), "exp");
	});

	it("rejects a token without a username", async () => {
		await expectRejected(
			await sign({ preferred_username: undefined }),
			"preferred_username",
		);
	});

	it("rejects symmetric and unsigned tokens", async () => {
		const hs256 = await new SignJWT({ preferred_username: "rider" })
			.setProtectedHeader({ alg: "HS256", kid: "current" })
			.setIssuer(issuer)
			.setAudience(AUDIENCE)
			.setExpirationTime("5m")
			.sign(new TextEncoder().encode("a".repeat(32)));
		await expectRejected(hs256, "alg");

		const encode = (value: unknown) =>
			Buffer.from(JSON.stringify(value)).toString("base64url");
		const claims = {
			iss: issuer,
			aud: AUDIENCE,
			exp: now() + 300,
			preferred_username: "rider",
		};
		await expectRejected(
			`${encode({ alg: "none" })}.${encode(claims)}.`,
			"alg",
		);
	});

	it("rejects something that is not a JWT", async () => {
		await expectRejected("garbage", "Invalid");
	});
});

describe("token listener: routing", () => {
	it("needs a token even for routes that are public on the main listener", async () => {
		expect((await get("/api/public-webhook")).status).toBe(401);
	});

	it("does not serve the web app", async () => {
		const headers = bearer(await sign());
		expect((await get("/index.html", headers)).status).toBe(404);
	});
});

describe("token listener: identity provider", () => {
	it("caches discovery and keys, across key ids", async () => {
		const app = tokenApp();
		const tokens = [
			await sign(),
			await sign(),
			await sign({}, { key: rotated.privateKey, kid: "rotated" }),
		];
		for (const token of tokens) {
			expect((await get("/api/whoami", bearer(token), app)).status).toBe(200);
		}
		expect(discoveryHits).toBe(1);
		expect(jwksHits).toBe(1);
	});

	it("answers 503 while the issuer is down and recovers afterwards", async () => {
		const app = tokenApp();
		const headers = bearer(await sign());
		down = true;
		expect((await get("/api/whoami", headers, app)).status).toBe(503);
		down = false;
		expect((await get("/api/whoami", headers, app)).status).toBe(200);
	});

	it("answers 503 when only the keys cannot be fetched", async () => {
		jwksDown = true;
		expect((await get("/api/whoami", bearer(await sign()))).status).toBe(503);
	});

	it("refuses a discovery document of another issuer", async () => {
		publishedIssuer = "https://evil.example/";
		expect((await get("/api/whoami", bearer(await sign()))).status).toBe(503);
	});

	it("accepts OIDC_ISSUER without its trailing slash", async () => {
		const verify = createOidcVerifier({
			issuer: issuer.slice(0, -1),
			audience: AUDIENCE,
		});
		expect((await verify(await sign())).username).toBe("rider");
	});
});

describe("main listener", () => {
	it("keeps using the proxy header and ignores Bearer tokens", async () => {
		const headers = { "x-authentik-username": "web-user" };
		expect(
			await (await api.request("/api/whoami", { headers })).json(),
		).toEqual({ user: "web-user" });
		// A bypass route pointed at the main port must fail, not half-work.
		expect(
			(await api.request("/api/whoami", { headers: bearer(await sign()) }))
				.status,
		).toBe(401);
	});
});

describe("OIDC configuration", () => {
	const ports = { PORT: 3001, OIDC_PORT: 3002 };

	it("starts nothing when unset", () => {
		expect(
			startTokenListener(api, ports, { hostname: "localhost", idleTimeout: 1 }),
		).toBeNull();
	});

	it("refuses half a configuration or a shared port", () => {
		expect(() => readOidcConfig({ ...ports, OIDC_ISSUER: issuer })).toThrow();
		expect(() => readOidcConfig({ ...ports, OIDC_AUDIENCE: "x" })).toThrow();
		expect(() =>
			readOidcConfig({
				PORT: 3001,
				OIDC_PORT: 3001,
				OIDC_ISSUER: issuer,
				OIDC_AUDIENCE: "x",
			}),
		).toThrow();
	});

	it("serves token requests on a real socket", async () => {
		const server = startTokenListener(
			api,
			{ PORT: 1, OIDC_PORT: 0, OIDC_ISSUER: issuer, OIDC_AUDIENCE: AUDIENCE },
			{ hostname: "localhost", idleTimeout: 5 },
		);
		try {
			const url = `http://localhost:${server?.port}/api/whoami`;
			const spoof = { "x-authentik-username": "victim" };
			expect((await fetch(url, { headers: spoof })).status).toBe(401);
			const ok = await fetch(url, {
				headers: { ...spoof, ...bearer(await sign()) },
			});
			expect(await ok.json()).toEqual({ user: "rider" });
		} finally {
			await server?.stop(true);
		}
	});
});
