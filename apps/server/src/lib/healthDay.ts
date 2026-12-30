import type { SleepStages } from "@fit-analyzer/shared";

/** The source of the days in `health_daily_history` that the app reads. */
export const APPLE_HEALTH_SOURCE = "apple_health";

export interface HealthDaySleep {
	durationMinutes: number;
	efficiencyPercent: number | null;
	stages: SleepStages | null;
	/** ISO instants; null on days copied from an older source without them. */
	start: string | null;
	end: string | null;
}

/** One stored day. Null means that nothing is known. */
export interface HealthDay {
	restingHeartRate: number | null;
	sleepHeartRate: number | null;
	morningHeartRate: number | null;
	hrvMs: number | null;
	respiratoryRate: number | null;
	spo2: number | null;
	temperatureC: number | null;
	weightKg: number | null;
	sleep: HealthDaySleep | null;
}

export type DatedHealthDay = HealthDay & { date: string };

/**
 * Whether a day says something about recovery: a night, a resting heart rate or
 * HRV. Weight, temperature and the like do not.
 */
export function hasReadinessData(
	day: Record<
		"restingHeartRate" | "sleepHeartRate" | "hrvMs" | "sleep",
		unknown
	>,
): boolean {
	return (
		day.sleep != null ||
		day.restingHeartRate != null ||
		day.sleepHeartRate != null ||
		day.hrvMs != null
	);
}

export function isEmptyHealthDay(day: HealthDay): boolean {
	return Object.values(day).every((value) => value == null);
}

/**
 * Each value that came in replaces the stored one. Null keeps it, unless the
 * value is among the `cleared` ones.
 */
export function mergeHealthDays(
	stored: HealthDay,
	incoming: HealthDay,
	cleared: readonly (keyof HealthDay)[],
): HealthDay {
	const kept = { ...stored };
	for (const key of cleared) kept[key] = null;
	return {
		restingHeartRate: incoming.restingHeartRate ?? kept.restingHeartRate,
		sleepHeartRate: incoming.sleepHeartRate ?? kept.sleepHeartRate,
		morningHeartRate: incoming.morningHeartRate ?? kept.morningHeartRate,
		hrvMs: incoming.hrvMs ?? kept.hrvMs,
		respiratoryRate: incoming.respiratoryRate ?? kept.respiratoryRate,
		spo2: incoming.spo2 ?? kept.spo2,
		temperatureC: incoming.temperatureC ?? kept.temperatureC,
		weightKg: incoming.weightKg ?? kept.weightKg,
		sleep: incoming.sleep ?? kept.sleep,
	};
}
