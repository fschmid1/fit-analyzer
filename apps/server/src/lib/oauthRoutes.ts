import type { Context, Hono } from "hono";
import { getUserId } from "./getUserId.js";
import type { OAuth2Flow, OAuth2Provider } from "./oauth2.js";
import { oauthStateStore, setOAuthStateMeta } from "./oauthStateStore.js";

export interface OAuthRouteOptions {
	provider: OAuth2Provider;
	flow: OAuth2Flow;
	/**
	 * Inspect the connect request: extra authorize params, data to carry to the
	 * callback, or an error that refuses the request.
	 */
	prepare?(c: Context): {
		error?: string;
		params?: Record<string, string>;
		meta?: Record<string, string>;
	};
	/** Exchange the code and store the connection. Throw to refuse it. */
	complete(input: {
		c: Context;
		userId: string;
		code: string;
		state: string;
	}): Promise<void>;
}

/** Mount /connect, /callback and /disconnect for an OAuth provider. */
export function mountOAuthRoutes(app: Hono, options: OAuthRouteOptions): void {
	const { provider, flow } = options;
	const { name } = provider;
	const envPrefix = name.toUpperCase();

	app.get("/connect", (c) => {
		if (!provider.clientId || !provider.clientSecret) {
			return c.json(
				{
					error: `${envPrefix}_CLIENT_ID and ${envPrefix}_CLIENT_SECRET are not configured`,
				},
				501,
			);
		}
		if (!provider.redirectUri) {
			return c.json(
				{ error: `${envPrefix}_REDIRECT_URI is not configured` },
				501,
			);
		}

		const userId = getUserId(c);
		const { error, params, meta } = options.prepare?.(c) ?? {};
		if (error) return c.json({ error }, 400);

		const state = oauthStateStore.create(name, userId);
		for (const [key, value] of Object.entries(meta ?? {})) {
			setOAuthStateMeta(state, key, value);
		}
		console.log(`[${name}] Initiating OAuth for user ${userId}`);
		return c.redirect(flow.buildAuthorizeUrl(state, params));
	});

	app.get("/callback", async (c) => {
		const failed = `/settings?${name}=error`;
		const { code, state, error } = c.req.query();
		if (error || !code || !state) {
			console.warn(
				`[${name}] OAuth denied or missing params: ${error ?? "no code/state"}`,
			);
			return c.redirect(failed);
		}

		const userId = oauthStateStore.consume(name, state);
		if (!userId) {
			console.warn(`[${name}] Invalid or expired state parameter`);
			return c.redirect(failed);
		}

		try {
			await options.complete({ c, userId, code, state });
		} catch (err) {
			console.error(`[${name}] Callback error:`, err);
			return c.redirect(failed);
		}
		console.log(`[${name}] Connected user ${userId}`);
		return c.redirect(`/settings?${name}=connected`);
	});

	app.delete("/disconnect", async (c) => {
		await flow.deauthorize(getUserId(c));
		return c.json({ ok: true });
	});
}
