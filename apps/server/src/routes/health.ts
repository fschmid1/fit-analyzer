import { Hono } from "hono";
import type { HealthHistoryEntry, StatsResponse } from "@fit-analyzer/shared";
import { getOwHistory, getOwLastSync } from "../lib/owClient.js";
import { getHaeLastSync, getHaeHistory } from "../lib/haeClient.js";
import { resolveHealth } from "../lib/healthSource.js";
import {
	computeActivityStats,
	computeAllTimeEstimates,
} from "../lib/athleteStats.js";
import { getUserId } from "../lib/getUserId.js";

const health = new Hono();

health.get("/", async (c) => {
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

	const resolved = await resolveHealth(userId);
	const healthData = resolved?.data ?? null;
	const sourceUsed = resolved?.source ?? null;
	const activityStats = computeActivityStats(userId, startDate, endDate);

	const { estimatedFtp, estimatedVo2max } = computeAllTimeEstimates(
		userId,
		healthData,
	);

	// Determine last sync timestamp + history from the active source
	let lastSyncAt: string | null = null;
	let history: HealthHistoryEntry[] = [];
	if (sourceUsed === "health_auto_export") {
		lastSyncAt = getHaeLastSync(userId);
		history = await getHaeHistory(userId, startDate, endDate);
	} else if (sourceUsed === "openwearables") {
		lastSyncAt = getOwLastSync(userId);
		history = getOwHistory(userId, startDate, endDate);
	}

	return c.json({
		health: healthData,
		activityStats,
		sourceUsed,
		lastSyncAt,
		history,
		estimatedFtp,
		estimatedVo2max,
	} satisfies StatsResponse);
});

export { health };
