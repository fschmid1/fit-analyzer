import type { HealthData, HealthHistoryEntry } from "@fit-analyzer/shared";
import {
	HEALTH_CONTEXT_DAYS,
	healthHistoryDateRange,
	recentDateWindow,
} from "./healthDates.js";
import type { DatedHealthDay, HealthDay } from "./healthDay.js";
import { healthHistoryRepo } from "./healthHistory.js";
import {
	mean,
	round1,
	rounded,
	summarizeMetric,
	summarizeSleep,
	summarizeTemperature,
} from "./healthSummary.js";

/**
 * The athlete's health as the stats page and the coach see it. Both read it
 * here, so they always talk about the same numbers.
 */

/**
 * Apple's own value, so that the app agrees with Apple Health. The average
 * while asleep is a different figure, often some beats higher. It only stands
 * in on days without Apple's.
 */
function restingHeartRate(day: HealthDay): number | null {
	return day.restingHeartRate ?? day.sleepHeartRate;
}

function summarizeMorningHeartRate(
	values: number[],
): HealthData["morningHeartRate"] {
	const average = mean(values);
	if (average == null) return null;
	const latest = values[0];
	return {
		current: Math.round(latest),
		trend7d: Math.round(average),
		status:
			latest > average + 5
				? "elevated"
				: latest < average * 0.9
					? "lower"
					: "normal",
	};
}

/**
 * "Now" and 7-day figures, over the seven days ending at the newest one. The
 * weight comes separately: it is the last known one, whatever its date.
 */
function summarizeHealth(
	days: DatedHealthDay[],
	weighed: { date: string; weightKg: number } | null,
): HealthData | null {
	if (days.length === 0) return null;
	const newestFirst = recentDateWindow(
		days.toSorted((a, b) => b.date.localeCompare(a.date)),
		HEALTH_CONTEXT_DAYS,
	);
	const temperature = newestFirst.find((day) => day.temperatureC != null);

	return {
		rhr: summarizeMetric(newestFirst.map(restingHeartRate), "rhr"),
		hrv: summarizeMetric(
			newestFirst.map((day) => day.hrvMs),
			"hrv",
		),
		respiratoryRate: summarizeMetric(
			newestFirst.map((day) => day.respiratoryRate),
			"respiratoryRate",
		),
		spo2: summarizeMetric(
			newestFirst.map((day) => day.spo2),
			"spo2",
		),
		temperature:
			temperature?.temperatureC != null
				? summarizeTemperature(temperature.temperatureC)
				: null,
		morningHeartRate: summarizeMorningHeartRate(
			newestFirst.flatMap((day) => day.morningHeartRate ?? []),
		),
		sleep: summarizeSleep(
			newestFirst.flatMap(({ date, sleep }) =>
				sleep
					? [
							{
								date,
								durationMinutes: sleep.durationMinutes,
								quality:
									sleep.efficiencyPercent != null
										? `${sleep.efficiencyPercent}% efficiency`
										: null,
								efficiencyPercent: sleep.efficiencyPercent,
								stages: sleep.stages,
							},
						]
					: [],
			),
		),
		bodyComposition: {
			weightKg: weighed?.weightKg ?? null,
			asOf: weighed?.date ?? null,
		},
	};
}

/**
 * The athlete's current health, or null without any recent day, also when an
 * older weight is known: the stats pages go by it to show health at all.
 */
export function getHealthData(userId: string): HealthData | null {
	// One day more than the window, for a phone whose timezone is ahead.
	const { startDate, endDate } = healthHistoryDateRange(
		HEALTH_CONTEXT_DAYS + 1,
	);
	return summarizeHealth(
		healthHistoryRepo.range(userId, startDate, endDate),
		healthHistoryRepo.newestWeight(userId, endDate),
	);
}

const roundedTo1 = (value: number | null) =>
	value != null ? round1(value) : null;

export function toHistoryEntry(day: DatedHealthDay): HealthHistoryEntry {
	return {
		date: day.date,
		rhr: rounded(restingHeartRate(day)),
		hrv: roundedTo1(day.hrvMs),
		respiratoryRate: roundedTo1(day.respiratoryRate),
		spo2: roundedTo1(day.spo2),
		temperature: roundedTo1(day.temperatureC),
		morningHeartRate: rounded(day.morningHeartRate),
		sleepDurationMinutes: day.sleep?.durationMinutes ?? null,
		sleepEfficiencyPercent: day.sleep?.efficiencyPercent ?? null,
		deepMinutes: day.sleep?.stages?.deepMinutes ?? null,
		remMinutes: day.sleep?.stages?.remMinutes ?? null,
	};
}

/** Daily values for the charts, oldest first. */
export function getHealthHistory(
	userId: string,
	startDate: string,
	endDate: string,
): HealthHistoryEntry[] {
	return healthHistoryRepo
		.range(userId, startDate, endDate)
		.map(toHistoryEntry);
}
