import type { HealthContext } from "@fit-analyzer/shared";
import type { Database } from "bun:sqlite";
import { db } from "../db.js";
import { HEALTH_CONTEXT_DAYS, healthHistoryDateRange } from "./healthDates.js";

function formatSleepDuration(minutes: number): string {
	const h = Math.floor(minutes / 60);
	const m = Math.round(minutes % 60);
	return `${h}h ${String(m).padStart(2, "0")}m`;
}

/** Format a HealthContext into the coach prompt block. "" when empty. */
export function formatHealthContext(
	ctx: HealthContext,
	sourceLabel: string,
): string {
	const parts: string[] = [];
	parts.push(
		`*Health data retrieved from ${sourceLabel} — this is live, up-to-date data.*`,
	);

	if (ctx.rhr?.current != null) {
		let rhrLine = `- Resting Heart Rate: ${ctx.rhr.current} bpm`;
		if (ctx.rhr.trend7d != null) {
			rhrLine += ` (7-day avg: ${ctx.rhr.trend7d} bpm)`;
			if (ctx.rhr.status === "elevated") {
				rhrLine +=
					" ⚠ Elevated — may indicate fatigue, illness, or incomplete recovery.";
			}
		}
		parts.push(rhrLine);
	}

	if (ctx.morningHeartRate?.current != null) {
		let mhrLine = `- Morning Heart Rate: ${ctx.morningHeartRate.current} bpm`;
		if (ctx.morningHeartRate.trend7d != null) {
			mhrLine += ` (7-day avg: ${ctx.morningHeartRate.trend7d} bpm)`;
			if (ctx.morningHeartRate.status === "elevated") {
				mhrLine +=
					" ⚠ Elevated — may indicate fatigue, illness, or incomplete recovery.";
			}
		}
		parts.push(mhrLine);
	}

	if (ctx.hrv?.current != null) {
		let hrvLine = `- HRV: ${ctx.hrv.current} ms`;
		if (ctx.hrv.trend7d != null) {
			hrvLine += ` (7-day avg: ${ctx.hrv.trend7d} ms)`;
			if (ctx.hrv.status === "lower") {
				hrvLine +=
					" ⚠ Declining — may indicate accumulated stress or overtraining.";
			}
		}
		parts.push(hrvLine);
	}

	if (ctx.respiratoryRate?.current != null) {
		let rrLine = `- Respiratory Rate: ${ctx.respiratoryRate.current} rpm`;
		if (ctx.respiratoryRate.trend7d != null) {
			rrLine += ` (7-day avg: ${ctx.respiratoryRate.trend7d} rpm)`;
		}
		parts.push(rrLine);
	}

	if (ctx.spo2?.current != null) {
		let spo2Line = `- SpO2: ${ctx.spo2.current}%`;
		if (ctx.spo2.trend7d != null) {
			spo2Line += ` (7-day avg: ${ctx.spo2.trend7d}%)`;
		}
		parts.push(spo2Line);
	}

	if (ctx.temperature?.current != null) {
		parts.push(
			`- Body Temperature: ${ctx.temperature.current}°C (${ctx.temperature.status})`,
		);
	}

	if (ctx.sleep) {
		if (ctx.sleep.avgDurationMinutes7d != null) {
			parts.push(
				`- Average Sleep (7 days): ${formatSleepDuration(ctx.sleep.avgDurationMinutes7d)}`,
			);
		}
		if (ctx.sleep.avgEfficiencyPercent7d != null) {
			parts.push(
				`- Average Sleep Efficiency (7 days): ${ctx.sleep.avgEfficiencyPercent7d}%`,
			);
		}
		if (ctx.sleep.avgStages7d) {
			const s = ctx.sleep.avgStages7d;
			parts.push(
				`- Avg Sleep Stages (7d): Awake ${s.awakeMinutes}m, Light ${s.lightMinutes}m, Deep ${s.deepMinutes}m, REM ${s.remMinutes}m`,
			);
		}
		if (ctx.sleep.recentNights.length > 0) {
			const last = ctx.sleep.recentNights[0];
			if (last.durationMinutes > 0) {
				let lastNight = `- Last Night's Sleep (${last.date}): ${formatSleepDuration(last.durationMinutes)}`;
				if (last.quality) {
					lastNight += `, Quality: ${last.quality}`;
				}
				if (last.stages) {
					lastNight += `, Stages: Awake ${last.stages.awakeMinutes}m, Light ${last.stages.lightMinutes}m, Deep ${last.stages.deepMinutes}m, REM ${last.stages.remMinutes}m`;
				}
				parts.push(lastNight);
			}
		}
	}

	if (parts.length <= 1) return "";
	return parts.join("\n");
}

type HealthSourceName = "health_auto_export" | "openwearables";

interface HealthSourcePolicy {
	setting: "health_auto_export" | "openwearables" | "auto";
	/** True when HAE has snapshots inside its live 8-day context window. */
	haeHasHistory: boolean;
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
	const haeWindow = healthHistoryDateRange(HEALTH_CONTEXT_DAYS + 1, now);
	const haeHasHistory =
		setting !== "openwearables" &&
		database
			.prepare(
				`SELECT 1 AS present FROM health_daily_history
				  WHERE user_id = ? AND source = 'health_auto_export'
				    AND date >= ? AND date <= ?
				  LIMIT 1`,
			)
			.get(userId, haeWindow.startDate, haeWindow.endDate) != null;
	const freshnessSources: HealthSourceName[] =
		setting === "auto"
			? ["health_auto_export", "openwearables"]
			: setting === "health_auto_export"
				? haeHasHistory
					? ["health_auto_export"]
					: ["openwearables"]
				: ["openwearables"];
	return { setting, haeHasHistory, freshnessSources };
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

	const tryHae = async (): Promise<HealthContext | null> => {
		try {
			const { getHaeHealthContext } = await import("./haeClient.js");
			return await getHaeHealthContext(userId);
		} catch (err) {
			console.warn("[health_data] HAE health context fetch failed:", err);
			return null;
		}
	};
	const tryOw = async () => {
		try {
			const { getRawHealthContext } = await import("./owClient.js");
			return await getRawHealthContext(userId);
		} catch (err) {
			console.warn("[health_data] OW health context fetch failed:", err);
			return null;
		}
	};

	const finish = async (
		context: HealthContext | null,
		sourceLabel: string,
		source: "health_auto_export" | "openwearables",
	): Promise<HealthSourceResolved> => ({
		context,
		sourceLabel,
		formatted: context ? formatHealthContext(context, sourceLabel) : "",
		newestRelevantDate:
			context && options.freshDate
				? newestRelevantHealthDateForSource(
						userId,
						source,
						db,
						options.freshDate,
					)
				: null,
	});

	if (policy.setting === "health_auto_export") {
		const haeCtx = await tryHae();
		if (haeCtx) {
			return finish(haeCtx, "Health Auto Export", "health_auto_export");
		}
		const owCtx = await tryOw();
		if (owCtx) return finish(owCtx, "OpenWearables", "openwearables");
		return finish(null, "OpenWearables", "openwearables");
	}
	if (policy.setting === "auto") {
		const haeCtx = await tryHae();
		if (haeCtx) {
			const resolved = await finish(
				haeCtx,
				"Health Auto Export",
				"health_auto_export",
			);
			if (
				!options.freshDate ||
				resolved.newestRelevantDate === options.freshDate
			) {
				return resolved;
			}
			const owCtx = await tryOw();
			if (owCtx) {
				const owResolved = await finish(
					owCtx,
					"OpenWearables",
					"openwearables",
				);
				if (owResolved.newestRelevantDate === options.freshDate) {
					return owResolved;
				}
			}
			return resolved;
		}
	}
	const ow = await tryOw();
	if (ow) return finish(ow, "OpenWearables", "openwearables");
	return finish(null, "OpenWearables", "openwearables");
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
	for (const row of rows) {
		try {
			if (qualifiesHealthSnapshot(source, JSON.parse(row.data))) {
				return row.date;
			}
		} catch {
			/* ignore malformed snapshot */
		}
	}
	return null;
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
	for (const row of rows) {
		if (row.source !== "health_auto_export" && row.source !== "openwearables") {
			continue;
		}
		if (!sources.includes(row.source)) continue;
		try {
			if (qualifiesHealthSnapshot(row.source, JSON.parse(row.data))) {
				return true;
			}
		} catch {
			/* ignore malformed snapshot */
		}
	}
	return false;
}
