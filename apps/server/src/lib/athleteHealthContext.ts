import type { HealthContext } from "@fit-analyzer/shared";
import type { Database } from "bun:sqlite";
import { db } from "../db.js";
import { HEALTH_CONTEXT_DAYS, healthHistoryDateRange } from "./healthDates.js";

function formatSleepDuration(minutes: number): string {
	const h = Math.floor(minutes / 60);
	const m = Math.round(minutes % 60);
	return `${h}h ${String(m).padStart(2, "0")}m`;
}

const ELEVATED_WARNING =
	" ⚠ Elevated — may indicate fatigue, illness, or incomplete recovery.";
const HRV_WARNING =
	" ⚠ Declining — may indicate accumulated stress or overtraining.";

function formatMetricLine(
	label: string,
	metric: HealthContext["rhr"],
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
	ctx: HealthContext,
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

type HealthSourceName = "health_auto_export" | "openwearables";

interface HealthSourcePolicy {
	setting: "health_auto_export" | "openwearables" | "auto";
	/** Sources that can satisfy freshness for the active setting. */
	freshnessSources: HealthSourceName[];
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
	context: HealthContext | null;
	sourceLabel: string;
	formatted: string;
	/** Newest sleep-night date represented in the context, when any. */
	newestRelevantDate: string | null;
};

/** Resolve the athlete's active health source exactly as the health_data tool does. */
export async function resolveActiveHealthContext(
	userId: string,
	options: { freshDate?: string } = {},
): Promise<HealthSourceResolved> {
	const policy = healthSourcePolicy(userId, db);

	const fetchContext = async (
		source: HealthSourceName,
	): Promise<HealthContext | null> => {
		try {
			if (source === "health_auto_export") {
				const { getHaeHealthContext } = await import("./haeClient.js");
				return await getHaeHealthContext(userId);
			}
			const { getRawHealthContext } = await import("./owClient.js");
			return await getRawHealthContext(userId);
		} catch (err) {
			console.warn(`[health_data] ${source} health context fetch failed:`, err);
			return null;
		}
	};

	const resolve = async (
		source: HealthSourceName,
	): Promise<HealthSourceResolved | null> => {
		const context = await fetchContext(source);
		if (!context) return null;
		const sourceLabel =
			source === "health_auto_export" ? "Health Auto Export" : "OpenWearables";
		return {
			context,
			sourceLabel,
			formatted: formatHealthContext(context, sourceLabel),
			newestRelevantDate: options.freshDate
				? newestRelevantHealthDateForSource(
						userId,
						source,
						db,
						options.freshDate,
					)
				: null,
		};
	};

	const empty = (): HealthSourceResolved => ({
		context: null,
		sourceLabel: "OpenWearables",
		formatted: "",
		newestRelevantDate: null,
	});

	if (policy.setting !== "auto") {
		if (policy.setting === "health_auto_export") {
			const hae = await resolve("health_auto_export");
			if (hae) return hae;
		}
		return (await resolve("openwearables")) ?? empty();
	}

	const hae = await resolve("health_auto_export");
	if (
		hae &&
		(!options.freshDate || hae.newestRelevantDate === options.freshDate)
	) {
		return hae;
	}
	const ow = await resolve("openwearables");
	if (
		ow &&
		(!options.freshDate || ow.newestRelevantDate === options.freshDate)
	) {
		return ow;
	}
	return hae ?? ow ?? empty();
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
	source: "health_auto_export" | "openwearables",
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

/**
 * The newest date with qualifying sleep/RHR/HRV data for one persisted health
 * source. Used by readiness to ensure the resolved context itself is fresh,
 * not just some other source's snapshot.
 */
function snapshotQualifies(
	source: "health_auto_export" | "openwearables",
	data: string,
): boolean {
	try {
		return qualifiesHealthSnapshot(source, JSON.parse(data));
	} catch {
		return false;
	}
}

export function newestRelevantHealthDateForSource(
	userId: string,
	source: "health_auto_export" | "openwearables",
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
