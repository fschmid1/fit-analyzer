import type { HealthData } from "@fit-analyzer/shared";
import { db } from "../db.js";
import { getHaeHealthContext } from "./haeClient.js";
import type { HealthHistorySource } from "./healthHistory.js";
import { getRawHealthContext } from "./owClient.js";

/**
 * Which health source answers for an athlete. The dashboard and the coach both
 * resolve here, so they always talk about the same numbers.
 */

const getHealthSourceStmt = db.prepare<{ health_source: string }, [string]>(
	"SELECT health_source FROM user_settings WHERE user_id = ?",
);

/** The athlete's setting: a source, or "auto". */
export function getHealthSource(userId: string): string {
	return getHealthSourceStmt.get(userId)?.health_source ?? "openwearables";
}

/** Sources to try for a setting, in order. */
export function healthSourceOrder(setting: string): HealthHistorySource[] {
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
}

type HealthReader = (userId: string) => Promise<HealthData | null>;

const READERS: Record<HealthHistorySource, HealthReader> = {
	openwearables: getRawHealthContext,
	health_auto_export: getHaeHealthContext,
};

/** One source's data. A source that throws counts as having none. */
export async function readHealthSource(
	userId: string,
	source: HealthHistorySource,
	readers: Record<HealthHistorySource, HealthReader> = READERS,
): Promise<HealthData | null> {
	try {
		return await readers[source](userId);
	} catch (err) {
		console.warn(`[health] Failed to read ${source}:`, err);
		return null;
	}
}

/** The first source with data. */
export async function resolveHealth(
	userId: string,
	setting: string = getHealthSource(userId),
	readers: Record<HealthHistorySource, HealthReader> = READERS,
): Promise<ResolvedHealth | null> {
	for (const source of healthSourceOrder(setting)) {
		const data = await readHealthSource(userId, source, readers);
		if (data) return { source, data };
	}
	return null;
}
