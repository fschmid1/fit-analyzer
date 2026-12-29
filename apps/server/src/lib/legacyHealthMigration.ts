import type { SleepStages } from "@fit-analyzer/shared";
import type { Database } from "bun:sqlite";
import {
	APPLE_HEALTH_SOURCE,
	type HealthDay,
	isEmptyHealthDay,
} from "./healthDay.js";

/**
 * Copies the days of the health sources that came before the iOS app, Health
 * Auto Export and OpenWearables, so that trends go on until its first upload.
 * The old rows stay: a rolled-back server reads them.
 */

const MIGRATION = "copy-legacy-health-days";
const MORNING_WINDOW_MS = 30 * 60 * 1000;

interface HealthAutoExportDay {
	rhr?: number | null;
	hrv?: number | null;
	respiratoryRate?: number | null;
	spo2?: number | null;
	temperature?: number | null;
	sleep?: {
		durationMinutes?: number | null;
		efficiencyPercent?: number | null;
		stages?: SleepStages | null;
		sleepStart?: string | null;
		sleepEnd?: string | null;
	} | null;
	heartRateReadings?: { date: string; avg: number }[];
	bodyComposition?: { weightKg?: number | null } | null;
}

interface OpenWearablesDay {
	sleep?: {
		durationMinutes?: number | null;
		efficiencyPercent?: number | null;
		stages?: SleepStages | null;
		avgHeartRateBpm?: number | null;
		avgHrvSdnnMs?: number | null;
		avgRespiratoryRate?: number | null;
		avgSpo2Percent?: number | null;
	} | null;
	weightKg?: number | null;
	bodyTemperatureC?: number | null;
	dailyRestingHeartRateBpm?: number | null;
	dailyHrvSdnnMs?: number | null;
}

/** Both sources wrote 0 for some missing values. */
const positive = (value: number | null | undefined): number | null =>
	typeof value === "number" && value > 0 ? value : null;

const instant = (value: string | null | undefined): number | null => {
	const time = value ? Date.parse(value) : Number.NaN;
	return Number.isNaN(time) ? null : time;
};

const isoOrNull = (time: number | null) =>
	time != null ? new Date(time).toISOString() : null;

/**
 * Its app sent heart-rate readings, from which the server worked out the
 * average while asleep and the lowest value after waking.
 */
export function fromHealthAutoExport(day: HealthAutoExportDay): HealthDay {
	const duration = positive(day.sleep?.durationMinutes);
	const end = instant(day.sleep?.sleepEnd);
	// The start was often missing.
	const start =
		instant(day.sleep?.sleepStart) ??
		(end != null && duration != null ? end - duration * 60_000 : null);

	const asleep: number[] = [];
	const morning: number[] = [];
	for (const reading of day.heartRateReadings ?? []) {
		const time = instant(reading.date);
		const value = positive(reading.avg);
		if (time == null || value == null || end == null) continue;
		if (start != null && time >= start && time <= end) asleep.push(value);
		if (time >= end && time <= end + MORNING_WINDOW_MS) morning.push(value);
	}

	return {
		restingHeartRate: positive(day.rhr),
		sleepHeartRate:
			asleep.length > 0
				? asleep.reduce((sum, value) => sum + value, 0) / asleep.length
				: null,
		morningHeartRate: morning.length > 0 ? Math.min(...morning) : null,
		hrvMs: positive(day.hrv),
		respiratoryRate: positive(day.respiratoryRate),
		spo2: positive(day.spo2),
		temperatureC: positive(day.temperature),
		weightKg: positive(day.bodyComposition?.weightKg),
		sleep:
			day.sleep && duration != null
				? {
						durationMinutes: Math.round(duration),
						efficiencyPercent: day.sleep.efficiencyPercent ?? null,
						stages: day.sleep.stages ?? null,
						start: isoOrNull(start),
						end: isoOrNull(end),
					}
				: null,
	};
}

/**
 * Its daily resting heart rate came before the average while asleep, so that
 * one is only a stand-in here. The 7-day averages it put on the newest day are
 * left out: they are not values of that day.
 */
export function fromOpenWearables(day: OpenWearablesDay): HealthDay {
	const { sleep } = day;
	const duration = positive(sleep?.durationMinutes);
	return {
		restingHeartRate:
			positive(day.dailyRestingHeartRateBpm) ??
			positive(sleep?.avgHeartRateBpm),
		sleepHeartRate: null,
		morningHeartRate: null,
		hrvMs: positive(day.dailyHrvSdnnMs) ?? positive(sleep?.avgHrvSdnnMs),
		respiratoryRate: positive(sleep?.avgRespiratoryRate),
		spo2: positive(sleep?.avgSpo2Percent),
		temperatureC: positive(day.bodyTemperatureC),
		weightKg: positive(day.weightKg),
		sleep:
			sleep && duration != null
				? {
						durationMinutes: Math.round(duration),
						efficiencyPercent:
							sleep.efficiencyPercent != null
								? Math.round(sleep.efficiencyPercent)
								: null,
						stages: sleep.stages ?? null,
						start: null,
						end: null,
					}
				: null,
	};
}

/** Runs once per database. Health Auto Export wins a day that both have. */
export function migrateLegacyHealthDays(db: Database): void {
	db.exec(`
		CREATE TABLE IF NOT EXISTS data_migrations (
			name       TEXT PRIMARY KEY,
			applied_at TEXT NOT NULL DEFAULT (datetime('now'))
		)
	`);
	if (db.prepare("SELECT 1 FROM data_migrations WHERE name = ?").get(MIGRATION))
		return;

	// A day of Health Auto Export can hold a thousand readings, so the days are
	// loaded one by one.
	const days = db
		.prepare<{ user_id: string; source: string; date: string }, []>(
			`SELECT user_id, source, date FROM health_daily_history
			  WHERE source IN ('health_auto_export', 'openwearables')
			  ORDER BY source`,
		)
		.all();
	const loadStmt = db.prepare<
		{ data: string; updated_at: string },
		[string, string, string]
	>(
		`SELECT data, updated_at FROM health_daily_history
		  WHERE user_id = ? AND source = ? AND date = ?`,
	);
	const insertStmt = db.prepare(
		`INSERT INTO health_daily_history (user_id, source, date, data, updated_at)
		 VALUES (?, '${APPLE_HEALTH_SOURCE}', ?, ?, ?)
		 ON CONFLICT(user_id, source, date) DO NOTHING`,
	);

	db.transaction(() => {
		let copied = 0;
		for (const { user_id, source, date } of days) {
			const row = loadStmt.get(user_id, source, date);
			if (!row) continue;
			let day: HealthDay;
			try {
				const data = JSON.parse(row.data);
				day =
					source === "openwearables"
						? fromOpenWearables(data)
						: fromHealthAutoExport(data);
			} catch (error) {
				console.warn(`[db] Skipped the ${source} day ${date}:`, error);
				continue;
			}
			if (isEmptyHealthDay(day)) continue;
			copied += insertStmt.run(
				user_id,
				date,
				JSON.stringify(day),
				row.updated_at,
			).changes;
		}
		db.prepare("INSERT INTO data_migrations (name) VALUES (?)").run(MIGRATION);
		if (copied > 0) console.log(`[db] Copied ${copied} days to Apple Health`);
	})();
}
