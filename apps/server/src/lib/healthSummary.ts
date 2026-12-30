import type {
	HealthData,
	HealthMetric,
	HealthMetricStatus,
	SleepStages,
} from "@fit-analyzer/shared";

/** Derivations of current and 7-day figures from daily values. */

type AveragedMetric = "rhr" | "hrv" | "respiratoryRate" | "spo2";

export const round1 = (value: number): number => Math.round(value * 10) / 10;

export const rounded = (value: number | null): number | null =>
	value != null ? Math.round(value) : null;

export function mean(values: number[]): number | null {
	return values.length > 0
		? values.reduce((sum, value) => sum + value, 0) / values.length
		: null;
}

function determineStatus(
	latest: number,
	avg: number,
	metric: AveragedMetric,
): HealthMetricStatus {
	switch (metric) {
		case "rhr":
			return latest > avg + 5 ? "elevated" : "normal";
		case "hrv":
			return latest < avg * 0.9 ? "lower" : "normal";
		default: {
			const tolerance = metric === "respiratoryRate" ? 2 : 1;
			if (latest - avg > tolerance) return "higher";
			if (latest - avg < -tolerance) return "lower";
			return "normal";
		}
	}
}

/**
 * Latest value against the window's mean. `values` are newest first; missing
 * and non-positive readings are ignored.
 */
export function summarizeMetric(
	values: Array<number | null | undefined>,
	metric: AveragedMetric,
): HealthMetric | null {
	const readings = values.filter((v): v is number => v != null && v > 0);
	const avg = mean(readings);
	if (avg == null) return null;
	const round = metric === "rhr" || metric === "hrv" ? Math.round : round1;
	return {
		current: round(readings[0]),
		trend7d: round(avg),
		status: determineStatus(readings[0], avg, metric),
	};
}

export function summarizeTemperature(celsius: number): HealthMetric {
	return {
		current: round1(celsius),
		trend7d: null,
		status: celsius > 37.5 ? "higher" : celsius < 36.0 ? "lower" : "normal",
	};
}

export function formatSleepDuration(minutes: number): string {
	const h = Math.floor(minutes / 60);
	const m = Math.round(minutes % 60);
	return `${h}h ${String(m).padStart(2, "0")}m`;
}

export interface SleepNight {
	date: string;
	durationMinutes: number;
	quality: string | null;
	efficiencyPercent: number | null;
	stages: SleepStages | null;
}

/** Nights (newest first) plus their window averages; null without any night. */
export function summarizeSleep(nights: SleepNight[]): HealthData["sleep"] {
	if (nights.length === 0) return null;

	const avgDurationMinutes7d = mean(
		nights.map((n) => n.durationMinutes).filter((d) => d > 0),
	);
	const avgEfficiency = mean(
		nights
			.map((n) => n.efficiencyPercent)
			.filter((e): e is number => e != null),
	);
	const stages = nights
		.map((n) => n.stages)
		.filter((s): s is SleepStages => s != null);
	const avgStage = (key: keyof SleepStages) =>
		Math.round(mean(stages.map((s) => s[key] ?? 0)) ?? 0);

	return {
		recentNights: nights.map((night) => ({
			...night,
			durationFormatted: formatSleepDuration(night.durationMinutes),
		})),
		avgDurationMinutes7d,
		avgDurationFormatted7d:
			avgDurationMinutes7d != null
				? formatSleepDuration(avgDurationMinutes7d)
				: null,
		avgEfficiencyPercent7d:
			avgEfficiency != null ? Math.round(avgEfficiency) : null,
		avgStages7d:
			stages.length > 0
				? {
						awakeMinutes: avgStage("awakeMinutes"),
						lightMinutes: avgStage("lightMinutes"),
						deepMinutes: avgStage("deepMinutes"),
						remMinutes: avgStage("remMinutes"),
					}
				: null,
	};
}
