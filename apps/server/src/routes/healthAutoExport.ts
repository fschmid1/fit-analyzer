import type { HaeStatus } from "@fit-analyzer/shared";
import { Hono } from "hono";
import {
	getUserIdByHaeToken,
	ingestHaePayload,
	clearHaeCache,
	hasHaeToken,
	getHaeLastSync,
} from "../lib/haeClient.js";
import { db } from "../db.js";
import { clearSourceHistory } from "../lib/healthHistory.js";
import { getHealthSource } from "../lib/healthSource.js";
import { getUserId } from "../lib/getUserId.js";
import { enqueueReadiness } from "../lib/proactiveTriggers.js";
import { coachTriggerQueue } from "../lib/coachTriggerQueue.js";
import { todayInTrainingTimezone } from "../lib/trainingToday.js";

const healthAutoExport = new Hono();

// ─── POST /api/health-auto-export ──── ingest incoming data ─────────────────

healthAutoExport.post("/", async (c) => {
	const apiKey = c.req.header("x-api-key");
	if (!apiKey) {
		return c.json({ error: "Missing X-API-Key header" }, 401);
	}

	const userId = getUserIdByHaeToken(apiKey);
	if (!userId) {
		return c.json({ error: "Invalid API key" }, 401);
	}

	let rawPayload: unknown;
	try {
		rawPayload = await c.req.json();
	} catch (err) {
		console.error("[hae] Failed to parse JSON body:", err);
		return c.json({ error: "Invalid JSON body" }, 400);
	}

	// Health Auto Export sends either {"metrics":[...]} or {"data":{"metrics":[...]}}
	const payload =
		typeof rawPayload === "object" &&
		rawPayload !== null &&
		"data" in rawPayload &&
		typeof (rawPayload as Record<string, unknown>).data === "object" &&
		(rawPayload as Record<string, unknown>).data !== null
			? (rawPayload as Record<string, unknown>).data
			: rawPayload;

	if (
		typeof payload !== "object" ||
		payload === null ||
		!Array.isArray((payload as Record<string, unknown>).metrics)
	) {
		console.error("[hae] Rejected payload without a metrics array");
		return c.json({ error: "Expected JSON with a 'metrics' array" }, 400);
	}

	try {
		const metrics =
			(payload as { metrics?: Array<{ name: string }> }).metrics ?? [];
		const metricNames = metrics.map((m) => m.name);
		console.log(`[hae] Received metric names: ${metricNames.join(", ")}`);
		const result = ingestHaePayload(
			userId,
			payload as {
				metrics?: Array<{
					name: string;
					units: string;
					data: Array<{ date: string; qty: number }>;
				}>;
			},
		);
		console.log(
			`[hae] Ingested ${result.received} metrics for user ${userId}, dates: ${result.dates.join(", ")}`,
		);
		clearHaeCache(userId);
		const today = todayInTrainingTimezone(userId);
		if (result.dates.includes(today)) {
			if (enqueueReadiness(userId)) {
				void coachTriggerQueue.pump();
			}
		}
		return c.json(result, 200);
	} catch (err) {
		console.error(`[hae] Ingestion failed for user ${userId}:`, err);
		return c.json(
			{ error: err instanceof Error ? err.message : "Ingestion failed" },
			500,
		);
	}
});

// ─── GET /api/health-auto-export/status ─────────────────────────────────────

healthAutoExport.get("/status", (c) => {
	const userId = getUserId(c);

	const configured = hasHaeToken(userId);
	const lastSyncAt = getHaeLastSync(userId);

	return c.json({
		configured,
		lastSyncAt,
		healthSource: getHealthSource(userId),
	} satisfies HaeStatus);
});

// ─── POST /api/health-auto-export/generate-key ──────────────────────────────

const generateKeyStmt = db.prepare(
	`INSERT INTO user_settings (user_id, hae_api_token) VALUES (?, ?)
   ON CONFLICT(user_id) DO UPDATE SET hae_api_token = excluded.hae_api_token`,
);

healthAutoExport.post("/generate-key", (c) => {
	const userId = getUserId(c);

	const token = crypto.randomUUID().replace(/-/g, "");
	generateKeyStmt.run(userId, token);
	console.log(`[hae] Generated API key for user ${userId}`);

	return c.json({ apiKey: token });
});

// ─── DELETE /api/health-auto-export ──── clear token + history ─────────────

healthAutoExport.delete("/", (c) => {
	const userId = getUserId(c);

	db.prepare(
		"UPDATE user_settings SET hae_api_token = NULL, hae_last_sync_at = NULL WHERE user_id = ?",
	).run(userId);
	clearSourceHistory(userId, "health_auto_export");
	clearHaeCache(userId);

	console.log(`[hae] Cleared Health Auto Export data for user ${userId}`);
	return c.json({ ok: true });
});

export { healthAutoExport };
