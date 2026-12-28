import type { Database } from "bun:sqlite";
import {
	buildPowerBySecond,
	mapStoredRecords,
	normalizedPowerFromSeconds,
	peakPowerFromSeconds,
	type ActivitySummary,
	type StoredRecord,
} from "@fit-analyzer/shared";
import { db } from "../db.js";
import { computeDistanceKm } from "./waxedChainReminders.js";

/**
 * Values derived from a ride's per-second records, stored once per ride in
 * `activities.ride_metrics`. Lists and statistics read these instead of the
 * records, which run to megabytes per ride.
 *
 * Bump the version whenever a computation below changes; older rows are then
 * recomputed on their next read. A re-import inserts a new row without metrics,
 * so they can never describe replaced records.
 */
const RIDE_METRICS_VERSION = 1;

export const PEAK_POWER_SECONDS = {
	peak5s: 5,
	peak30s: 30,
	peak1min: 60,
	peak5min: 300,
	peak10min: 600,
	peak20min: 1200,
	peak60min: 3600,
} as const;

export type PeakPowerKey = keyof typeof PEAK_POWER_SECONDS;
export type PeakPowers = Record<PeakPowerKey, number | null>;

export interface RideMetrics {
	/** Null when the ride has no (readable) records. */
	peakPowers: PeakPowers | null;
	distanceKm: number | null;
	normalizedPower: number | null;
}

/** The columns a query must select for `rideMetricsRepo.forRow`. */
export interface RideMetricsRow {
	id: string;
	ride_metrics: string | null;
}

export function computeRideMetrics(records: StoredRecord[]): RideMetrics {
	if (records.length === 0) {
		return { peakPowers: null, distanceKm: null, normalizedPower: null };
	}
	const powerBySecond = buildPowerBySecond(mapStoredRecords(records));
	const peakPowers = Object.fromEntries(
		Object.entries(PEAK_POWER_SECONDS).map(([key, seconds]) => [
			key,
			peakPowerFromSeconds(powerBySecond, seconds),
		]),
	) as PeakPowers;
	const distanceKm = Math.round(computeDistanceKm(records) * 10) / 10;
	return {
		peakPowers,
		distanceKm: distanceKm > 0 ? distanceKm : null,
		normalizedPower: normalizedPowerFromSeconds(powerBySecond),
	};
}

/**
 * The stored summary with its peak powers replaced by the derived ones (stored
 * values may come from an older algorithm) and, for rides saved before
 * `totalDistanceKm` existed, the distance filled in.
 */
export function applyRideMetrics(
	summary: ActivitySummary,
	metrics: RideMetrics,
): ActivitySummary {
	const { peakPowers } = metrics;
	return {
		...summary,
		totalDistanceKm:
			"totalDistanceKm" in summary
				? summary.totalDistanceKm
				: metrics.distanceKm,
		...(peakPowers
			? {
					peak1minPower: peakPowers.peak1min,
					peak5minPower: peakPowers.peak5min,
					peak20minPower: peakPowers.peak20min,
				}
			: {}),
	};
}

function parseMetrics(raw: string | null): RideMetrics | null {
	if (!raw) return null;
	try {
		const { version, ...metrics } = JSON.parse(raw) as RideMetrics & {
			version: number;
		};
		return version === RIDE_METRICS_VERSION ? metrics : null;
	} catch {
		return null;
	}
}

function parseRecords(raw: string | undefined): StoredRecord[] {
	try {
		const parsed: unknown = JSON.parse(raw ?? "[]");
		return Array.isArray(parsed) ? (parsed as StoredRecord[]) : [];
	} catch {
		return [];
	}
}

export function createRideMetricsRepo(database: Database) {
	const recordsStmt = database.prepare<{ records: string }, [string]>(
		"SELECT records FROM activities WHERE id = ?",
	);
	const storeStmt = database.prepare(
		"UPDATE activities SET ride_metrics = ? WHERE id = ?",
	);

	return {
		/** The ride's metrics, computed from its records and stored if missing. */
		forRow(row: RideMetricsRow): RideMetrics {
			const stored = parseMetrics(row.ride_metrics);
			if (stored) return stored;
			const metrics = computeRideMetrics(
				parseRecords(recordsStmt.get(row.id)?.records),
			);
			storeStmt.run(
				JSON.stringify({ version: RIDE_METRICS_VERSION, ...metrics }),
				row.id,
			);
			return metrics;
		},
	};
}

export const rideMetricsRepo = createRideMetricsRepo(db);
