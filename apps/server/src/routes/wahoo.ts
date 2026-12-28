import { Hono } from "hono";
import { db } from "../db.js";
import { env } from "../env.js";
import { importActivity } from "../lib/activityImporter.js";
import { isActivityDeleted } from "../lib/activityTombstones.js";
import {
	wahooWorkoutToPayload,
	type WahooWorkout,
	type WahooWorkoutSummary,
	type WahooWorkoutsResponse,
} from "../lib/wahooImportAdapter.js";
import { getUserId } from "../lib/getUserId.js";
import { mountOAuthRoutes } from "../lib/oauthRoutes.js";
import {
	isWahooWebhookEnabled,
	setWahooWebhookEnabled,
	wahooFlow,
	wahooProvider,
	wahooTokenStore,
} from "../lib/wahooConnection.js";

const wahoo = new Hono();

// ─── Types ────────────────────────────────────────────────────────────────────

interface WahooWebhookEvent {
	event_type: "workout_summary";
	webhook_token: string;
	user: { id: number };
	workout_summary: WahooWorkoutSummary & {
		workout: Pick<
			WahooWorkout,
			"id" | "starts" | "minutes" | "name" | "workout_type_id"
		> & { workout_type_family_id?: number };
	};
}

/**
 * Fetch a workout's FIT file, parse it, and persist it via the shared importer.
 * - "imported" / "updated": workout was imported (newly or as a replacement)
 * - "skipped": not a biking workout, unchanged, or deleted by the athlete — do
 *   not retry
 * - "pending": workout is biking but has no downloadable FIT file yet — the
 *   caller may want to retry later (Wahoo uploads the FIT file to its CDN
 *   asynchronously, and does NOT re-fire the workout_summary webhook when it
 *   becomes available, so the webhook handler polls for it).
 */
async function importWorkout(
	userId: string,
	workout: WahooWorkout,
): Promise<"imported" | "updated" | "skipped" | "pending"> {
	if (isActivityDeleted(db, "wahoo", String(workout.id), userId)) {
		return "skipped";
	}
	const result = await wahooWorkoutToPayload(userId, workout);
	if ("skipped" in result) {
		return result.skipped === "not-biking" ? "skipped" : "pending";
	}

	return (await importActivity(db, result.payload)).status;
}

/**
 * Fetch a single workout by ID from the Wahoo API.
 */
async function fetchWorkout(
	workoutId: number,
	accessToken: string,
): Promise<WahooWorkout> {
	const res = await fetch(
		`https://api.wahooligan.com/v1/workouts/${workoutId}`,
		{
			headers: { Authorization: `Bearer ${accessToken}` },
		},
	);
	if (!res.ok) {
		throw new Error(`Failed to fetch workout ${workoutId}: ${res.status}`);
	}
	return (await res.json()) as WahooWorkout;
}

// ─── Routes ───────────────────────────────────────────────────────────────────

mountOAuthRoutes(wahoo, {
	provider: wahooProvider,
	flow: wahooFlow,
	complete: async ({ userId, code }) => {
		const token = await wahooFlow.exchangeCode(code);
		// Webhooks are matched to a local user by this id.
		if (token.providerUserId == null) {
			throw new Error("Could not resolve the Wahoo user id");
		}
		wahooTokenStore.upsert({ userId, ...token });
	},
});

/** GET /api/wahoo/status — check connection status */
wahoo.get("/status", (c) => {
	const userId = getUserId(c);

	const token = wahooTokenStore.get(userId);
	if (!token) return c.json({ connected: false });

	return c.json({
		connected: true,
		wahooUserId: token.providerUserId,
		scope: token.scope,
		webhookEnabled: isWahooWebhookEnabled(userId),
	});
});

/** POST /api/wahoo/sync — import biking workouts. Pass daysBack=all for all time. */
wahoo.post("/sync", async (c) => {
	const userId = getUserId(c);

	const daysBackParam = c.req.query("daysBack");

	let accessToken: string;
	try {
		accessToken = await wahooFlow.getValidToken(userId);
	} catch (err) {
		return c.json({ error: (err as Error).message }, 400);
	}

	let cutoffMs: number | undefined;
	if (daysBackParam !== "all") {
		const daysBack = Number(daysBackParam ?? "30");
		if (Number.isNaN(daysBack) || daysBack < 1 || daysBack > 365) {
			return c.json(
				{ error: "daysBack must be between 1 and 365, or 'all'" },
				400,
			);
		}
		cutoffMs = Date.now() - daysBack * 86400 * 1000;
	}

	let imported = 0;
	let updated = 0;
	let skipped = 0;
	let page = 1;
	const perPage = 100;

	// Process a single list workout item. The list endpoint omits
	// workout_type_family_id (and may return workout_summary as null), so we
	// always fetch the full workout and let importWorkout decide whether to
	// skip (non-biking family or no FIT file yet).
	const processListed = async (workout: WahooWorkout) => {
		try {
			const full = await fetchWorkout(workout.id, accessToken);
			const result = await importWorkout(userId, full);
			if (result === "imported") imported++;
			else if (result === "updated") updated++;
			else skipped++;
		} catch (err) {
			console.error(`[wahoo] Failed to import workout ${workout.id}:`, err);
		}
	};

	// Wahoo's /workouts is sorted by `starts` descending and has no date filter
	// param, so we paginate and stop once we cross the cutoff.
	// eslint-disable-next-line no-constant-condition
	while (true) {
		const url = `https://api.wahooligan.com/v1/workouts?per_page=${perPage}&page=${page}`;
		const listRes = await fetch(url, {
			headers: { Authorization: `Bearer ${accessToken}` },
		});
		if (!listRes.ok) {
			if (page === 1) {
				return c.json({ error: `Wahoo API error: ${listRes.status}` }, 502);
			}
			console.warn(`[wahoo] API error on page ${page}: ${listRes.status}`);
			break;
		}

		const data = (await listRes.json()) as WahooWorkoutsResponse;
		if (data.workouts.length === 0) break;

		// Stop paginating once all workouts on this page are older than the cutoff.
		if (cutoffMs != null) {
			const oldestOnPage = new Date(
				data.workouts[data.workouts.length - 1].starts,
			).getTime();
			if (oldestOnPage < cutoffMs) {
				// Still process the in-range workouts on this page before breaking.
				for (const workout of data.workouts) {
					if (new Date(workout.starts).getTime() < cutoffMs) break;
					await processListed(workout);
				}
				break;
			}
		}

		for (const workout of data.workouts) {
			await processListed(workout);
		}

		if (data.workouts.length < perPage) break;
		page++;
	}

	return c.json({ imported, updated, skipped });
});

// ─── Webhook ──────────────────────────────────────────────────────────────────

/**
 * POST /api/wahoo/webhook — receive workout_summary events from Wahoo.
 * Wahoo POSTs here when a workout summary is created/updated. We validate the
 * webhook_token, ack 200 immediately, then process in the background.
 *
 * Wahoo fires this webhook the moment a workout_summary is created, but the
 * downloadable FIT file is uploaded to Wahoo's CDN asynchronously and may not
 * be available yet — and Wahoo does NOT re-fire the webhook when the file
 * becomes available. So when importWorkout reports "pending" (no FIT file yet),
 * we poll Wahoo's /workouts/:id endpoint with increasing backoff until the FIT
 * file shows up (or we exhaust the retry schedule).
 */
wahoo.post("/webhook", async (c) => {
	if (!env.WAHOO_WEBHOOK_TOKEN) {
		console.warn(
			"[wahoo] Webhook received but WAHOO_WEBHOOK_TOKEN not configured",
		);
		return c.json({ error: "Webhook not configured" }, 501);
	}

	const event = await c.req.json<WahooWebhookEvent>();

	// Validate authenticity via the shared webhook token
	if (event.webhook_token !== env.WAHOO_WEBHOOK_TOKEN) {
		console.warn("[wahoo] Webhook token mismatch — rejecting");
		return c.json({ error: "Forbidden" }, 403);
	}

	// Acknowledge immediately so Wahoo doesn't retry
	const response = c.json({ ok: true }, 200);

	if (event.event_type !== "workout_summary") {
		console.log(`[wahoo] Ignoring webhook event type: ${event.event_type}`);
		return response;
	}

	// Process in background — don't block the response
	(async () => {
		try {
			const tokenRow = wahooTokenStore.getByProviderUserId(event.user.id);
			if (!tokenRow) {
				console.log(
					`[wahoo] Webhook for unknown Wahoo user ${event.user.id} — no local token`,
				);
				return;
			}

			const userId = tokenRow.userId;
			const workoutId = event.workout_summary.workout.id;

			// Backoff schedule (ms) for re-fetching the workout while the FIT
			// file is still uploading to Wahoo's CDN. Wahoo doesn't re-fire the
			// webhook when the file lands, so we poll until it's available.
			// Total worst-case wait ≈ 6 minutes.
			const backoffScheduleMs = [
				15_000, 30_000, 60_000, 120_000, 120_000, 60_000,
			];

			let result: "imported" | "updated" | "skipped" | "pending" = "pending";
			for (let attempt = 0; attempt < backoffScheduleMs.length; attempt++) {
				// Re-resolve the access token each iteration — it may expire
				// during the long backoff window.
				const accessToken = await wahooFlow.getValidToken(userId);
				const full = await fetchWorkout(workoutId, accessToken);
				result = await importWorkout(userId, full);
				if (result !== "pending") break;

				const delayMs = backoffScheduleMs[attempt];
				console.log(
					`[wahoo] Workout ${workoutId} FIT file not ready — retry ${attempt + 1}/${backoffScheduleMs.length} in ${delayMs / 1000}s`,
				);
				await Bun.sleep(delayMs);
			}

			if (result === "pending") {
				console.warn(
					`[wahoo] Workout ${workoutId} FIT file never became available after ${backoffScheduleMs.length} retries — giving up`,
				);
			} else {
				console.log(
					`[wahoo] Webhook import result for workout ${workoutId}: ${result}`,
				);
			}
		} catch (err) {
			console.error("[wahoo] Webhook background processing failed:", err);
		}
	})();

	return response;
});

// ─── Webhook registration ─────────────────────────────────────────────────────

/**
 * Derive the webhook URL from WAHOO_REDIRECT_URI by replacing /callback with /webhook.
 * e.g. https://fit.schmid-felix.de/api/wahoo/callback → https://fit.schmid-felix.de/api/wahoo/webhook
 */
function deriveWebhookUrl(): string {
	if (!env.WAHOO_REDIRECT_URI) {
		throw new Error("WAHOO_REDIRECT_URI is not configured");
	}
	return env.WAHOO_REDIRECT_URI.replace(/\/callback$/, "/webhook");
}

/** PUT /api/wahoo/webhook/register — enable webhooks on the Wahoo user record */
wahoo.post("/webhook/register", async (c) => {
	const userId = getUserId(c);

	if (!env.WAHOO_WEBHOOK_TOKEN) {
		return c.json({ error: "WAHOO_WEBHOOK_TOKEN is not configured" }, 501);
	}

	let accessToken: string;
	try {
		accessToken = await wahooFlow.getValidToken(userId);
	} catch (err) {
		return c.json({ error: (err as Error).message }, 400);
	}

	const webhookUrl = deriveWebhookUrl();
	const params = new URLSearchParams({
		"user[webhook_enabled]": "true",
		"user[webhook_url]": webhookUrl,
		"user[webhook_token]": env.WAHOO_WEBHOOK_TOKEN,
	});

	const res = await fetch("https://api.wahooligan.com/v1/user", {
		method: "PUT",
		headers: {
			Authorization: `Bearer ${accessToken}`,
			"Content-Type": "application/x-www-form-urlencoded",
		},
		body: params,
	});

	if (!res.ok) {
		console.error(`[wahoo] Failed to register webhook: ${res.status}`);
		return c.json({ error: `Wahoo API error: ${res.status}` }, 502);
	}

	setWahooWebhookEnabled(userId, true);
	console.log(`[wahoo] Registered webhook ${webhookUrl} for user ${userId}`);
	return c.json({ ok: true, webhookUrl });
});

/** DELETE /api/wahoo/webhook/register — disable webhooks on the Wahoo user record */
wahoo.delete("/webhook/register", async (c) => {
	const userId = getUserId(c);

	let accessToken: string;
	try {
		accessToken = await wahooFlow.getValidToken(userId);
	} catch (err) {
		return c.json({ error: (err as Error).message }, 400);
	}

	const params = new URLSearchParams({
		"user[webhook_enabled]": "false",
	});

	const res = await fetch("https://api.wahooligan.com/v1/user", {
		method: "PUT",
		headers: {
			Authorization: `Bearer ${accessToken}`,
			"Content-Type": "application/x-www-form-urlencoded",
		},
		body: params,
	});

	if (!res.ok) {
		console.error(`[wahoo] Failed to unregister webhook: ${res.status}`);
		return c.json({ error: `Wahoo API error: ${res.status}` }, 502);
	}

	setWahooWebhookEnabled(userId, false);
	console.log(`[wahoo] Unregistered webhook for user ${userId}`);
	return c.json({ ok: true });
});

export { wahoo };
