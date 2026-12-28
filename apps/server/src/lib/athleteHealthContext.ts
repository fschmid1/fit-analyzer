import type { HealthData } from "@fit-analyzer/shared";
import type { Database } from "bun:sqlite";
import { db } from "../db.js";
import { resolveHealth, snapshotQualifies } from "./healthSource.js";
import type { HealthHistorySource } from "./healthHistory.js";
import { formatSleepDuration } from "./healthSummary.js";
import { HEALTH_CONTEXT_DAYS, healthHistoryDateRange } from "./healthDates.js";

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

/** Format a HealthContext into the coach prompt block. "" when empty. */
export function formatHealthContext(
	ctx: HealthData,
	sourceLabel: string,
): string {
	const lines: Array<string | null> = [
		`*Health data retrieved from ${sourceLabel} — this is live, up-to-date data.*`,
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

const SOURCE_LABELS: Record<HealthHistorySource, string> = {
	health_auto_export: "Health Auto Export",
	openwearables: "OpenWearables",
};

interface HealthSourcePolicy {
	setting: "health_auto_export" | "openwearables" | "auto";
	/** Sources that can satisfy freshness for the active setting. */
	freshnessSources: HealthHistorySource[];
}

function healthSourcePolicy(
	userId: string,
	database: Database,
	now = new Date(),
): HealthSourcePolicy {
	const row = database
		.prepare("SELECT health_source FROM user_settings WHERE user_id = ?")
		.get(userId) as { health_source: string | null } | undefined;
	const raw = row?.health_source;
	const setting =
		raw === "health_auto_export" || raw === "auto" ? raw : "openwearables";
	if (setting === "auto") {
		return {
			setting,
			freshnessSources: ["health_auto_export", "openwearables"],
		};
	}
	if (setting === "health_auto_export") {
		const window = healthHistoryDateRange(HEALTH_CONTEXT_DAYS + 1, now);
		const haeHasHistory =
			database
				.prepare(
					`SELECT 1 AS present FROM health_daily_history
					  WHERE user_id = ? AND source = 'health_auto_export'
					    AND date >= ? AND date <= ?
					  LIMIT 1`,
				)
				.get(userId, window.startDate, window.endDate) != null;
		return {
			setting,
			freshnessSources: haeHasHistory
				? ["health_auto_export"]
				: ["openwearables"],
		};
	}
	return { setting, freshnessSources: ["openwearables"] };
}

/** True when OpenWearables is one of the active freshness sources for this user. */
export function isOpenWearablesFreshnessSource(
	userId: string,
	database: Database = db,
): boolean {
	return healthSourcePolicy(userId, database).freshnessSources.includes(
		"openwearables",
	);
}

export type HealthSourceResolved = {
	context: HealthData | null;
	sourceLabel: string;
	formatted: string;
	/** Newest date with sleep, resting HR or HRV in the source, when any. */
	newestRelevantDate: string | null;
};

/**
 * The athlete's active health source as the dashboard resolves it, formatted
 * for the coach. With `freshDate`, dates after that day are not considered.
 */
export async function resolveActiveHealthContext(
	userId: string,
	options: { freshDate?: string } = {},
): Promise<HealthSourceResolved> {
	const resolved = await resolveHealth(userId, options);
	const sourceLabel = SOURCE_LABELS[resolved?.source ?? "openwearables"];
	return {
		context: resolved?.data ?? null,
		sourceLabel,
		formatted: resolved ? formatHealthContext(resolved.data, sourceLabel) : "",
		newestRelevantDate: resolved?.newestDate ?? null,
	};
}

/**
 * Freshness gate for readiness: true only when a persisted snapshot for the
 * athlete's local date has today's sleep, resting HR or HRV. Derived from
 * health_daily_history, not the cached HealthContext.
 */
export function hasHealthForLocalDate(
	userId: string,
	localDate: string,
	_timezone?: string | null,
	database: Database = db,
): boolean {
	const sources = healthSourcePolicy(
		userId,
		database,
		new Date(`${localDate}T12:00:00Z`),
	).freshnessSources;
	const rows = database
		.prepare(
			`SELECT source, data FROM health_daily_history
			  WHERE user_id = ? AND date = ?`,
		)
		.all(userId, localDate) as Array<{ source: string; data: string }>;
	return rows.some((row) => {
		if (row.source !== "health_auto_export" && row.source !== "openwearables") {
			return false;
		}
		return (
			sources.includes(row.source) && snapshotQualifies(row.source, row.data)
		);
	});
}
