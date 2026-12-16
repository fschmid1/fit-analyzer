import { db } from "../db.js";
import { env } from "../env.js";
import {
	OAuth2Flow,
	type OAuth2Provider,
	type OAuth2TokenStore,
	type StoredToken,
} from "./oauth2.js";

/**
 * The Strava connection: provider, token table, OAuth flow, and the one place
 * that knows how to get a valid access token.
 *
 * Routes and the description publisher share this module so there is exactly
 * one token store and one flow. Mirrors `intervalsIcuConnection.ts`.
 */

interface StravaTokenResponse {
	access_token: string;
	refresh_token: string;
	expires_at: number;
	athlete: { id: number };
	scope?: string;
}

interface StravaTokenRow {
	user_id: string;
	access_token: string;
	refresh_token: string;
	expires_at: number;
	athlete_id: number;
	scope: string;
}

/** Scopes the app requests. `activity:write` powers the managed description. */
export const STRAVA_SCOPE = "read,activity:read_all,activity:write";

export const STRAVA_WRITE_SCOPE = "activity:write";

/**
 * Split a stored scope string into its individual grants.
 *
 * Strava is inconsistent about the separator: the token endpoint returns the
 * granted scopes space-delimited (`"read activity:read_all activity:write"`)
 * while the authorize request and redirect use commas. Splitting on both keeps
 * `canWrite` honest whichever one we stored.
 */
export function parseStravaScopes(scope: string | null | undefined): string[] {
	if (!scope) return [];
	return scope
		.split(/[\s,]+/)
		.map((part) => part.trim())
		.filter(Boolean);
}

/** True when the stored token can write to activities. */
export function hasStravaWriteScope(scope: string | null | undefined): boolean {
	return parseStravaScopes(scope).includes(STRAVA_WRITE_SCOPE);
}

function rowToToken(row: StravaTokenRow): StoredToken {
	return {
		userId: row.user_id,
		accessToken: row.access_token,
		refreshToken: row.refresh_token,
		expiresAt: row.expires_at,
		providerUserId: row.athlete_id,
		scope: row.scope,
	};
}

export const stravaProvider: OAuth2Provider = {
	name: "strava",
	authorizeUrl: "https://www.strava.com/oauth/authorize",
	tokenUrl: "https://www.strava.com/oauth/token",
	clientId: env.STRAVA_CLIENT_ID ?? "",
	clientSecret: env.STRAVA_CLIENT_SECRET ?? "",
	redirectUri: env.STRAVA_REDIRECT_URI ?? "",
	scope: STRAVA_SCOPE,
	extraAuthorizeParams: { approval_prompt: "auto" },
	parseTokenResponse: (body) => {
		const b = body as StravaTokenResponse;
		return {
			accessToken: b.access_token,
			refreshToken: b.refresh_token,
			expiresAt: b.expires_at,
			providerUserId: b.athlete?.id ?? null,
			scope: b.scope ?? "",
		};
	},
};

const getTokenStmt = db.prepare<StravaTokenRow, [string]>(
	`SELECT user_id, access_token, refresh_token, expires_at, athlete_id, scope
   FROM strava_tokens WHERE user_id = ?`,
);

const getTokenByAthleteStmt = db.prepare<StravaTokenRow, [number]>(
	`SELECT user_id, access_token, refresh_token, expires_at, athlete_id, scope
   FROM strava_tokens WHERE athlete_id = ?`,
);

const upsertTokenStmt = db.prepare(
	`INSERT OR REPLACE INTO strava_tokens
     (user_id, access_token, refresh_token, expires_at, athlete_id, scope, updated_at)
   VALUES (?, ?, ?, ?, ?, ?, datetime('now'))`,
);

const updateTokenStmt = db.prepare(
	`UPDATE strava_tokens
   SET access_token = ?, refresh_token = ?, expires_at = ?, updated_at = datetime('now')
   WHERE user_id = ?`,
);

export const stravaTokenStore: OAuth2TokenStore = {
	get: (userId) => {
		const row = getTokenStmt.get(userId);
		return row ? rowToToken(row) : null;
	},
	getByProviderUserId: (athleteId) => {
		const row = getTokenByAthleteStmt.get(athleteId);
		return row ? rowToToken(row) : null;
	},
	upsert: (token) => {
		upsertTokenStmt.run(
			token.userId,
			token.accessToken,
			token.refreshToken,
			token.expiresAt,
			token.providerUserId ?? 0,
			token.scope,
		);
	},
	updateTokens: (userId, accessToken, refreshToken, expiresAt) => {
		updateTokenStmt.run(accessToken, refreshToken, expiresAt, userId);
	},
	delete: (userId) => {
		db.prepare("DELETE FROM strava_tokens WHERE user_id = ?").run(userId);
	},
};

export const stravaFlow = new OAuth2Flow(stravaProvider, stravaTokenStore);
