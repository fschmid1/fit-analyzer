import { type Context, Hono } from "hono";
import type { TokenBindings } from "./getUserId.js";
import {
	type OidcConfig,
	OidcTokenError,
	type OidcVerifier,
	createOidcVerifier,
} from "./oidcAuth.js";

/** The main app, as the token listener calls it. */
interface ApiApp {
	fetch: (request: Request, env: TokenBindings) => Response | Promise<Response>;
}

function unauthorized(c: Context, error: string) {
	console.warn(`[oidc] Rejected ${c.req.method} ${c.req.path}: ${error}`);
	return c.json({ error }, 401, { "WWW-Authenticate": "Bearer" });
}

/**
 * The API for clients that bypass the Authentik proxy (the iOS app).
 *
 * It is served on its own port, so the server knows from the socket that a
 * request did not pass the proxy; no header, including Host, decides it. Every
 * request needs a valid Bearer token, including routes that are public on the
 * main listener (webhooks, OAuth callbacks), and `x-authentik-*` headers are
 * ignored whether or not the reverse proxy strips them.
 */
export function createTokenApp(api: ApiApp, verify: OidcVerifier): Hono {
	const app = new Hono();
	app.all("/api/*", async (c) => {
		const token = c.req.header("authorization")?.match(/^Bearer +(\S+)$/i)?.[1];
		if (!token) return unauthorized(c, "Missing Bearer token");

		let tokenIdentity: TokenBindings["tokenIdentity"];
		try {
			tokenIdentity = await verify(token);
		} catch (error) {
			if (error instanceof OidcTokenError) {
				return unauthorized(c, error.message);
			}
			// Not a 401: the token may be fine, so the client must not sign out.
			console.error("[oidc] Could not verify a token:", error);
			return c.json({ error: "Identity provider unavailable" }, 503);
		}
		// The main app logs the request.
		return api.fetch(c.req.raw, { tokenIdentity });
	});
	app.notFound((c) => c.json({ error: "Not found" }, 404));
	return app;
}

interface OidcEnv {
	PORT: number;
	OIDC_PORT: number;
	OIDC_ISSUER?: string;
	OIDC_AUDIENCE?: string;
}

/** Null when OIDC is not configured. Throws on a half-finished configuration. */
export function readOidcConfig(env: OidcEnv): OidcConfig | null {
	const { OIDC_ISSUER: issuer, OIDC_AUDIENCE: audience } = env;
	if (!issuer && !audience) return null;
	if (!issuer || !audience) {
		throw new Error("OIDC_ISSUER and OIDC_AUDIENCE must be set together");
	}
	if (env.OIDC_PORT === env.PORT) {
		throw new Error("OIDC_PORT must differ from PORT");
	}
	return { issuer, audience };
}

/** Start the token listener when OIDC is configured; otherwise do nothing. */
export function startTokenListener(
	api: ApiApp,
	env: OidcEnv,
	options: { hostname: string; idleTimeout: number },
) {
	const config = readOidcConfig(env);
	if (!config) return null;
	const app = createTokenApp(api, createOidcVerifier(config));
	const server = Bun.serve({
		...options,
		port: env.OIDC_PORT,
		// Bun's second argument (the server) must not become Hono's env.
		fetch: (request) => app.fetch(request),
	});
	console.log(
		`Token API listening on http://${options.hostname}:${server.port}`,
	);
	return server;
}
