import type { HealthData } from "@fit-analyzer/shared";
import { getHealthData } from "./healthData.js";
import { hasReadinessData } from "./healthDay.js";
import { healthHistoryRepo } from "./healthHistory.js";
import { formatSleepDuration, round1 } from "./healthSummary.js";

const ELEVATED_WARNING =
	" ⚠ Elevated — may indicate fatigue, illness, or incomplete recovery.";
const HRV_WARNING =
	" ⚠ Declining — may indicate accumulated stress or overtraining.";

function formatMetricLine(
	label: string,
	metric: HealthData["rhr"],
	unit: string,
	warning?: { status: string; text: string },
): string | null {
	if (metric?.current == null) return null;
	const value = (n: number) => (unit === "%" ? `${n}%` : `${n} ${unit}`);
	let line = `- ${label}: ${value(metric.current)}`;
	if (metric.trend7d != null) {
		line += ` (7-day avg: ${value(metric.trend7d)})`;
		if (warning && metric.status === warning.status) line += warning.text;
	}
	return line;
}

function formatSleepStages(stages: {
	awakeMinutes: number;
	lightMinutes: number;
	deepMinutes: number;
	remMinutes: number;
}): string {
	return `Awake ${stages.awakeMinutes}m, Light ${stages.lightMinutes}m, Deep ${stages.deepMinutes}m, REM ${stages.remMinutes}m`;
}

/** Format health data into the coach prompt block. "" when empty. */
export function formatHealthContext(
	ctx: HealthData,
	newestDate: string | null,
): string {
	const lines: Array<string | null> = [
		`*Apple Health data, uploaded by the athlete's iPhone.${newestDate ? ` Newest day with sleep, resting HR or HRV: ${newestDate}.` : ""}*`,
		formatMetricLine("Resting Heart Rate", ctx.rhr, "bpm", {
			status: "elevated",
			text: ELEVATED_WARNING,
		}),
		formatMetricLine("Morning Heart Rate", ctx.morningHeartRate, "bpm", {
			status: "elevated",
			text: ELEVATED_WARNING,
		}),
		formatMetricLine("HRV", ctx.hrv, "ms", {
			status: "lower",
			text: HRV_WARNING,
		}),
		formatMetricLine("Respiratory Rate", ctx.respiratoryRate, "rpm"),
		formatMetricLine("SpO2", ctx.spo2, "%"),
		ctx.temperature?.current != null
			? `- Body Temperature: ${ctx.temperature.current}°C (${ctx.temperature.status})`
			: null,
		ctx.bodyComposition?.weightKg != null
			? `- Weight: ${round1(ctx.bodyComposition.weightKg)} kg (${ctx.bodyComposition.asOf})`
			: null,
	];

	if (ctx.sleep) {
		if (ctx.sleep.avgDurationMinutes7d != null) {
			lines.push(
				`- Average Sleep (7 days): ${formatSleepDuration(ctx.sleep.avgDurationMinutes7d)}`,
			);
		}
		if (ctx.sleep.avgEfficiencyPercent7d != null) {
			lines.push(
				`- Average Sleep Efficiency (7 days): ${ctx.sleep.avgEfficiencyPercent7d}%`,
			);
		}
		if (ctx.sleep.avgStages7d) {
			lines.push(
				`- Avg Sleep Stages (7d): ${formatSleepStages(ctx.sleep.avgStages7d)}`,
			);
		}
		const last = ctx.sleep.recentNights[0];
		if (last && last.durationMinutes > 0) {
			let lastNight = `- Last Night's Sleep (${last.date}): ${formatSleepDuration(last.durationMinutes)}`;
			if (last.quality) lastNight += `, Quality: ${last.quality}`;
			if (last.stages) {
				lastNight += `, Stages: ${formatSleepStages(last.stages)}`;
			}
			lines.push(lastNight);
		}
	}

	const parts = lines.filter((line): line is string => line != null);
	return parts.length <= 1 ? "" : parts.join("\n");
}

export interface ActiveHealthContext {
	context: HealthData | null;
	formatted: string;
	/** Newest date with sleep, resting HR or HRV, when any. */
	newestRelevantDate: string | null;
}

/**
 * The athlete's health as the dashboard shows it, formatted for the coach. With
 * `freshDate`, `newestRelevantDate` ignores dates after that day.
 */
export function resolveActiveHealthContext(
	userId: string,
	options: { freshDate?: string } = {},
): ActiveHealthContext {
	const context = getHealthData(userId);
	const newestRelevantDate = healthHistoryRepo.newestReadinessDate(
		userId,
		options.freshDate,
	);
	return {
		context,
		formatted: context ? formatHealthContext(context, newestRelevantDate) : "",
		newestRelevantDate,
	};
}

/** Whether the athlete's local date has a night, a resting HR or HRV. */
export function hasHealthForLocalDate(
	userId: string,
	localDate: string,
): boolean {
	return healthHistoryRepo
		.range(userId, localDate, localDate)
		.some(hasReadinessData);
}
