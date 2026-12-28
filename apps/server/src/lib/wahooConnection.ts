import { db } from "../db.js";
import { env } from "../env.js";
import { OAuth2Flow, type OAuth2Provider } from "./oauth2.js";
import { createOAuthTokenStore } from "./oauthTokenStore.js";

/** The Wahoo connection: provider, token table and OAuth flow. */

const WAHOO_SCOPE = "user_read user_write workouts_read offline_data";

export const wahooProvider: OAuth2Provider = {
	name: "wahoo",
	authorizeUrl: "https://api.wahooligan.com/oauth/authorize",
	tokenUrl: "https://api.wahooligan.com/oauth/token",
	clientId: env.WAHOO_CLIENT_ID ?? "",
	clientSecret: env.WAHOO_CLIENT_SECRET ?? "",
	redirectUri: env.WAHOO_REDIRECT_URI ?? "",
	scope: WAHOO_SCOPE,
	// Wahoo requires redirect_uri in the code-for-token exchange.
	extraExchangeParams: { redirect_uri: env.WAHOO_REDIRECT_URI ?? "" },
	parseTokenResponse: (body) => {
		const b = body as {
			access_token: string;
			refresh_token: string;
			expires_in: number;
		};
		return {
			accessToken: b.access_token,
			refreshToken: b.refresh_token,
			expiresAt: Math.floor(Date.now() / 1000) + b.expires_in,
			providerUserId: null, // fetched separately below
			scope: WAHOO_SCOPE,
		};
	},
	fetchProviderUserId: async (accessToken) => {
		const res = await fetch("https://api.wahooligan.com/v1/user", {
			headers: { Authorization: `Bearer ${accessToken}` },
		});
		if (!res.ok) {
			console.error(`[wahoo] Failed to fetch Wahoo user: ${res.status}`);
			return null;
		}
		return ((await res.json()) as { id: number }).id;
	},
	deauthorize: async (accessToken) => {
		await fetch("https://api.wahooligan.com/v1/permissions", {
			method: "DELETE",
			headers: { Authorization: `Bearer ${accessToken}` },
		});
		console.log("[wahoo] Deauthorized app");
	},
};

export const wahooTokenStore = createOAuthTokenStore(
	db,
	"wahoo_tokens",
	"wahoo_user_id",
);

export const wahooFlow = new OAuth2Flow(wahooProvider, wahooTokenStore);

const getWebhookEnabledStmt = db.prepare<{ webhook_enabled: number }, [string]>(
	"SELECT webhook_enabled FROM wahoo_tokens WHERE user_id = ?",
);

const setWebhookEnabledStmt = db.prepare(
	`UPDATE wahoo_tokens SET webhook_enabled = ?, updated_at = datetime('now') WHERE user_id = ?`,
);

export function isWahooWebhookEnabled(userId: string): boolean {
	return getWebhookEnabledStmt.get(userId)?.webhook_enabled === 1;
}

export function setWahooWebhookEnabled(userId: string, enabled: boolean): void {
	setWebhookEnabledStmt.run(enabled ? 1 : 0, userId);
}
