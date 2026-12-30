import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import type { HealthSyncStatus, StatsResponse } from "@fit-analyzer/shared";
import {
	computeActivityStats,
	computeAllTimeEstimates,
} from "../lib/athleteStats.js";
import { coachTriggerQueue } from "../lib/coachTriggerQueue.js";
import { getUserId } from "../lib/getUserId.js";
import { getHealthData, getHealthHistory } from "../lib/healthData.js";
import { hasReadinessData } from "../lib/healthDay.js";
import { healthHistoryRepo } from "../lib/healthHistory.js";
import { healthSync, parseHealthSyncBody } from "../lib/healthSync.js";
import { enqueueReadiness } from "../lib/proactiveTriggers.js";
import { todayInTrainingTimezone } from "../lib/trainingToday.js";

const health = new Hono();

health.get("/", (c) => {
	const userId = getUserId(c);

	const startDate = c.req.query("startDate");
	const endDate = c.req.query("endDate");

	if (!startDate || !endDate) {
		return c.json(
			{ error: "Missing required query params: startDate, endDate" },
			400,
		);
	}

	if (
		!/^\d{4}-\d{2}-\d{2}$/.test(startDate) ||
		!/^\d{4}-\d{2}-\d{2}$/.test(endDate)
	) {
		return c.json(
			{ error: "startDate and endDate must be in YYYY-MM-DD format" },
			400,
		);
	}

	const healthData = getHealthData(userId);
	return c.json({
		health: healthData,
		activityStats: computeActivityStats(userId, startDate, endDate),
		lastSyncAt: healthHistoryRepo.lastSyncAt(userId),
		history: getHealthHistory(userId, startDate, endDate),
		...computeAllTimeEstimates(userId, healthData),
	} satisfies StatsResponse);
});

/** GET /api/health/sync — when the iOS app last uploaded, and how far. */
health.get("/sync", (c) =>
	c.json(healthSync.status(getUserId(c)) satisfies HealthSyncStatus),
);

/** A full body is about 400 KB. */
const MAX_SYNC_BYTES = 2 * 1024 * 1024;

/** POST /api/health/sync — days and workouts from Apple Health. */
health.post(
	"/sync",
	bodyLimit({
		maxSize: MAX_SYNC_BYTES,
		onError: (c) => c.json({ error: "The upload is too large" }, 413),
	}),
	async (c) => {
		const userId = getUserId(c);
		const parsed = parseHealthSyncBody(await c.req.json().catch(() => null));
		if ("error" in parsed) return c.json({ error: parsed.error }, 400);

		const { body } = parsed;
		const status = healthSync.store(userId, body, new Date());

		const today = todayInTrainingTimezone(userId);
		if (body.days.some((day) => day.date === today && hasReadinessData(day))) {
			// The data is stored, and the scheduler looks for it again anyway: also
			// when it is too early in the day for the check.
			try {
				if (enqueueReadiness(userId)) void coachTriggerQueue.pump();
			} catch (error) {
				console.error("[health] Failed to queue the readiness check:", error);
			}
		}
		return c.json(status satisfies HealthSyncStatus);
	},
);

export { health };
