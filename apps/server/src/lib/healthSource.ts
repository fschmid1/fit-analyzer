import type { HealthData, HealthSource } from "@fit-analyzer/shared";
import type { Database } from "bun:sqlite";
import { db } from "../db.js";
import { getHaeHealthContext } from "./haeClient.js";
import { HEALTH_CONTEXT_DAYS, healthHistoryDateRange } from "./healthDates.js";
import type { HealthHistorySource } from "./healthHistory.js";
import { getRawHealthContext } from "./owClient.js";

/**
 * Which health source answers for an athlete. The dashboard and the coach both
 * resolve here, so they always talk about the same numbers.
 */

const getHealthSourceStmt = db.prepare<
	{ health_source: HealthSource },
	[string]
>("SELECT health_source FROM user_settings WHERE user_id = ?");

/** The athlete's setting: a source, or "auto". */
export function getHealthSource(userId: string): HealthSource {
	return getHealthSourceStmt.get(userId)?.health_source ?? "openwearables";
}

/** Sources to consider for a setting, preferred one first. */
function healthSourceOrder(setting: string): HealthHistorySource[] {
	switch (setting) {
		case "health_auto_export":
			return ["health_auto_export", "openwearables"];
		case "auto":
			return ["openwearables", "health_auto_export"];
		default:
			return ["openwearables"];
	}
}

export interface ResolvedHealth {
	source: HealthHistorySource;
	data: HealthData;
	/** Newest date with sleep, resting HR or HRV in the source, when any. */
	newestDate: string | null;
}

type HealthReader = (userId: string) => Promise<HealthData | null>;

const READERS: Record<HealthHistorySource, HealthReader> = {
	openwearables: getRawHealthContext,
	health_auto_export: getHaeHealthContext,
};

/** One source's data. A source that throws counts as having none. */
async function readHealthSource(
	userId: string,
	source: HealthHistorySource,
	readers: Record<HealthHistorySource, HealthReader>,
): Promise<HealthData | null> {
	try {
		return await readers[source](userId);
	} catch (err) {
		console.warn(`[health] Failed to read ${source}:`, err);
		return null;
	}
}

interface HealthSnapshotLike {
	sleep?: { durationMinutes?: number | null } | null;
	rhr?: number | null;
	hrv?: number | null;
	dailyRestingHeartRateBpm?: number | null;
	dailyHrvSdnnMs?: number | null;
	heartRateReadings?: unknown[];
	bodyComposition?: unknown;
	temperature?: number | null;
	bodyTemperatureC?: number | null;
	weightKg?: number | null;
	restingHeartRateBpm?: number | null;
	avgHrvSdnnMs?: number | null;
}

/**
 * Whether one persisted daily snapshot qualifies as fresh readiness data for
 * its date. Sleep for the night, resting HR or HRV qualify; body composition,
 * temperature, daytime heart-rate readings and current-only OW body summaries
 * do not.
 */
export function qualifiesHealthSnapshot(
	source: HealthHistorySource,
	raw: unknown,
): boolean {
	if (!raw || typeof raw !== "object") return false;
	const snap = raw as HealthSnapshotLike;
	const hasSleep =
		typeof snap.sleep?.durationMinutes === "number" &&
		snap.sleep.durationMinutes > 0;
	if (hasSleep) return true;
	if (source === "health_auto_export") {
		return (
			(typeof snap.rhr === "number" && snap.rhr > 0) ||
			(typeof snap.hrv === "number" && snap.hrv > 0)
		);
	}
	// OpenWearables: only the per-day series qualifies. The body-summary
	// averages (restingHeartRateBpm / avgHrvSdnnMs) are current-only.
	return (
		(typeof snap.dailyRestingHeartRateBpm === "number" &&
			snap.dailyRestingHeartRateBpm > 0) ||
		(typeof snap.dailyHrvSdnnMs === "number" && snap.dailyHrvSdnnMs > 0)
	);
}

export function snapshotQualifies(
	source: HealthHistorySource,
	data: string,
): boolean {
	try {
		return qualifiesHealthSnapshot(source, JSON.parse(data));
	} catch {
		return false;
	}
}

/**
 * The newest date, up to `maxDate`, with qualifying sleep/RHR/HRV data for one
 * persisted health source.
 */
export function newestRelevantHealthDateForSource(
	userId: string,
	source: HealthHistorySource,
	database: Database = db,
	maxDate?: string,
): string | null {
	const anchor = maxDate ?? new Date().toISOString().slice(0, 10);
	const window = healthHistoryDateRange(
		HEALTH_CONTEXT_DAYS + 1,
		new Date(`${anchor}T12:00:00Z`),
	);
	const upper = maxDate ?? window.endDate;
	const rows = database
		.prepare(
			`SELECT date, data FROM health_daily_history
			  WHERE user_id = ? AND source = ?
			    AND date >= ? AND date <= ?
			  ORDER BY date DESC`,
		)
		.all(userId, source, window.startDate, upper) as Array<{
		date: string;
		data: string;
	}>;
	return rows.find((row) => snapshotQualifies(source, row.data))?.date ?? null;
}

/**
 * The health data that answers for the athlete. A chosen source wins when it
 * has data; "auto" takes the source with the newest sleep, resting HR or HRV,
 * OpenWearables on a tie. `freshDate` ignores dates after that day.
 *
 * "auto" costs no extra requests: only OpenWearables is remote (and cached),
 * Health Auto Export is read from the database.
 */
export async function resolveHealth(
	userId: string,
	{
		freshDate,
		setting = getHealthSource(userId),
		readers = READERS,
	}: {
		freshDate?: string;
		setting?: string;
		readers?: Record<HealthHistorySource, HealthReader>;
	} = {},
): Promise<ResolvedHealth | null> {
	const read = async (
		source: HealthHistorySource,
	): Promise<ResolvedHealth | null> => {
		const data = await readHealthSource(userId, source, readers);
		if (!data) return null;
		// Looked up after the read, which may have stored newer days.
		const newestDate = newestRelevantHealthDateForSource(
			userId,
			source,
			db,
			freshDate,
		);
		return { source, data, newestDate };
	};
	const order = healthSourceOrder(setting);

	if (setting === "auto") {
		let newest: ResolvedHealth | null = null;
		for (const candidate of await Promise.all(order.map(read))) {
			if (!candidate) continue;
			if (!newest || (candidate.newestDate ?? "") > (newest.newestDate ?? "")) {
				newest = candidate;
			}
		}
		return newest;
	}

	for (const source of order) {
		const resolved = await read(source);
		if (resolved) return resolved;
	}
	return null;
}
