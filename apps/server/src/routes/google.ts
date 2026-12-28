import { Hono } from "hono";
import type { UpdateCalendarTimezoneBody } from "@fit-analyzer/shared";
import { getUserId } from "../lib/getUserId.js";
import { mountOAuthRoutes } from "../lib/oauthRoutes.js";
import { consumeOAuthStateMeta } from "../lib/oauthStateStore.js";
import {
	getGoogleConnection,
	googleFlow,
	googleProvider,
	googleTokenStore,
	setConnectionMetadata,
} from "../lib/googleCalendarConnection.js";
import { isValidTimezone } from "../lib/wallClock.js";
import { ensureTrainingCalendar } from "../lib/googleCalendarClient.js";
import {
	getTrainingTimezone,
	setTrainingTimezone,
} from "../lib/trainingTimezone.js";

/**
 * Calendar connection routes: OAuth against Google plus the one-time setup
 * that creates (or reuses) the dedicated Training calendar and records the
 * training timezone captured by the browser at connect time. Domain logic
 * (token store, revocation, connection access) lives in
 * lib/googleCalendarConnection.ts. Disconnecting revokes and deletes the token;
 * the Training calendar and its events deliberately survive.
 */

const google = new Hono();

mountOAuthRoutes(google, {
	provider: googleProvider,
	flow: googleFlow,
	// The training timezone is a property of the browser that starts the flow;
	// the callback is a different request, so it rides the OAuth state.
	prepare: (c) => {
		const tz = c.req.query("tz") ?? "";
		return isValidTimezone(tz)
			? { meta: { tz } }
			: { error: "Missing or invalid tz parameter (browser IANA timezone)" };
	},
	complete: async ({ userId, code, state }) => {
		const tz = consumeOAuthStateMeta(state, "tz");
		if (!tz || !isValidTimezone(tz)) {
			throw new Error("Missing captured timezone for callback");
		}
		const token = await googleFlow.exchangeCode(code);
		if (!token.refreshToken) {
			throw new Error("No refresh token in exchange response");
		}
		googleTokenStore.upsert({ userId, ...token });

		const { calendarId } = await ensureTrainingCalendar(token.accessToken, tz);
		setConnectionMetadata(userId, calendarId, tz);
	},
});

/** GET /api/google/status — Calendar connection status for the settings card. */
google.get("/status", (c) => {
	const userId = getUserId(c);

	const connection = getGoogleConnection(userId);
	if (!connection)
		return c.json({
			connected: false,
			calendarId: null,
			timezone: null,
			calendarUrl: null,
		});

	return c.json({
		connected: true,
		calendarId: connection.calendarId,
		timezone: getTrainingTimezone(userId),
		calendarUrl: connection.calendarId
			? `https://calendar.google.com/calendar/r?cid=${encodeURIComponent(connection.calendarId)}`
			: null,
	});
});

/** PATCH /api/google/timezone — update the training timezone. */
google.patch("/timezone", async (c) => {
	const userId = getUserId(c);

	const body = await c.req.json<UpdateCalendarTimezoneBody>();
	if (!isValidTimezone(body.timezone)) {
		return c.json({ error: "Invalid timezone" }, 400);
	}

	setTrainingTimezone(userId, body.timezone);
	return c.json({ ok: true });
});

export { google };
