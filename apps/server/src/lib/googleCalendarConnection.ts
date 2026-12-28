import { db } from "../db.js";
import { env } from "../env.js";
import { OAuth2Flow, type OAuth2Provider } from "./oauth2.js";
import { createOAuthTokenStore } from "./oauthTokenStore.js";
import {
	getTrainingTimezone,
	setTrainingTimezone,
} from "./trainingTimezone.js";

/**
 * Calendar connection domain module: the Google OAuth provider + token store,
 * and the per-user connection access (calendar id + training timezone) used
 * by the coach tools and system prompt. HTTP routes (routes/google.ts) are a
 * thin layer over this module.
 */

const getConnectionStmt = db.prepare<
	{ calendar_id: string | null; tz: string | null },
	[string]
>("SELECT calendar_id, tz FROM google_tokens WHERE user_id = ?");

// No provider-side user id in our model: Google sends no webhooks here.
export const googleTokenStore = createOAuthTokenStore(
	db,
	"google_tokens",
	null,
);

/** Google token revocation — kills the refresh token server-side. */
async function revokeGoogleToken(accessToken: string): Promise<void> {
	const res = await fetch("https://oauth2.googleapis.com/revoke", {
		method: "POST",
		headers: { "Content-Type": "application/x-www-form-urlencoded" },
		body: new URLSearchParams({ token: accessToken }),
	});
	if (!res.ok) throw new Error(`Token revoke failed: ${res.status}`);
}

export const googleProvider: OAuth2Provider = {
	name: "google",
	authorizeUrl: "https://accounts.google.com/o/oauth2/v2/auth",
	tokenUrl: "https://oauth2.googleapis.com/token",
	clientId: env.GOOGLE_CLIENT_ID ?? "",
	clientSecret: env.GOOGLE_CLIENT_SECRET ?? "",
	redirectUri: env.GOOGLE_REDIRECT_URI ?? "",
	scope: "https://www.googleapis.com/auth/calendar",
	// offline = refresh token; consent = force it again on re-connect.
	extraAuthorizeParams: {
		access_type: "offline",
		prompt: "consent",
	},
	// Google validates the exchange redirect_uri against both the GCP console
	// and the authorize request — it must be echoed here or the exchange 400s.
	extraExchangeParams: {
		redirect_uri: env.GOOGLE_REDIRECT_URI ?? "",
	},
	parseTokenResponse: (body) => {
		const b = body as {
			access_token: string;
			refresh_token?: string;
			expires_in: number;
			scope?: string;
		};
		return {
			accessToken: b.access_token,
			refreshToken: b.refresh_token ?? "",
			expiresAt: Math.floor(Date.now() / 1000) + b.expires_in,
			providerUserId: null,
			scope: b.scope ?? "",
		};
	},
	deauthorize: revokeGoogleToken,
};

export const googleFlow = new OAuth2Flow(googleProvider, googleTokenStore);

// ─── Connection metadata access ───────────────────────────────────────────────

export function getGoogleConnection(
	userId: string,
): { calendarId: string | null; tz: string | null } | null {
	const row = getConnectionStmt.get(userId);
	if (!row) return null;
	return { calendarId: row.calendar_id, tz: row.tz };
}

/** Valid access token + connection metadata for calendar work. Throws when
 * the Calendar connection is missing or incomplete. */
export async function getCalendarContext(userId: string): Promise<{
	accessToken: string;
	calendarId: string;
	timezone: string;
}> {
	const connection = getGoogleConnection(userId);
	if (!connection?.calendarId) {
		throw new Error("Google Calendar not connected");
	}
	const timezone = getTrainingTimezone(userId);
	if (!timezone) {
		throw new Error("Training timezone is not set");
	}
	const accessToken = await googleFlow.getValidToken(userId);
	return {
		accessToken,
		calendarId: connection.calendarId,
		timezone,
	};
}

/**
 * Record (or clear) the connection's calendar id + training timezone. The
 * timezone is the athlete's, not the connection's (ADR-0005), so it is also
 * written to user_settings; google_tokens.tz stays in step for older readers.
 */
export function setConnectionMetadata(
	userId: string,
	calendarId: string | null,
	tz: string | null,
): void {
	db.prepare(
		"UPDATE google_tokens SET calendar_id = ?, tz = ?, updated_at = datetime('now') WHERE user_id = ?",
	).run(calendarId, tz, userId);
	if (tz) setTrainingTimezone(userId, tz);
}
