import type { ActivitySummary } from "@fit-analyzer/shared";
import { db } from "../db.js";
import { crossTrainingSessionRepo } from "./crossTrainingSessionRepo.js";
import { rideMetricsRepo, type RideMetricsRow } from "./rideMetrics.js";
import { todayInTrainingTimezone } from "./trainingToday.js";
import { resolveFtp, type ResolvedFtp } from "./zonesService.js";

/** The window the coach and the Today summary look at. */
export const DEFAULT_LOAD_DAYS = 42;

const CTL_DAYS = 42;
const ATL_DAYS = 7;

/**
 * CTL and ATL are running averages that start from zero, so they are run over
 * this much history before the requested window. After 180 days the zero start
 * still weighs under 2 % of CTL.
 */
const WARMUP_DAYS = 180;

const ridesStmt = db.prepare<
	RideMetricsRow & { date: string; summary: string },
	[string, string, string]
>(
	`SELECT id, substr(date, 1, 10) AS date, summary, ride_metrics
	   FROM activities
	  WHERE user_id = ? AND substr(date, 1, 10) BETWEEN ? AND ?`,
);

export interface TrainingLoadDay {
	date: string;
	tss: number;
	ctl: number;
	atl: number;
	tsb: number;
}

export interface TrainingLoad {
	ftp: ResolvedFtp | null;
	/** One entry per day of the requested window, ending today. */
	days: TrainingLoadDay[];
	totalTss: number;
	crossTrainingLoad: number;
	crossTrainingSessions: number;
	/** Sessions in the window that no source gave a load for. */
	sessionsWithoutLoad: number;
	current: { ctl: number; atl: number; tsb: number; form: string };
}

/** False when the figures are all zero for want of anything to compute with. */
export function hasTrainingLoad(
	load: Pick<TrainingLoad, "ftp" | "crossTrainingSessions">,
): boolean {
	return load.ftp != null || load.crossTrainingSessions > 0;
}

/** Training Stress Score of one ride, or null when it carries no power. */
function rideTss(
	row: RideMetricsRow & { summary: string },
	ftp: number,
): number | null {
	let summary: ActivitySummary;
	try {
		summary = JSON.parse(row.summary) as ActivitySummary;
	} catch {
		return null;
	}
	const hours = (summary.totalTimerTime ?? 0) / 3600;
	if (hours <= 0) return null;
	const normalizedPower =
		summary.normalizedPower ?? rideMetricsRepo.forRow(row).normalizedPower;
	if (normalizedPower == null || normalizedPower <= 0) return null;
	return Math.round((normalizedPower / ftp) ** 2 * hours * 100);
}

function describeForm(tsb: number): string {
	if (tsb > 15) return "fresh/transitional";
	if (tsb > 0) return "rested/ready";
	if (tsb > -10) return "balanced";
	if (tsb > -25) return "productive fatigue";
	return "deep fatigue/risk of overtraining";
}

function addDays(date: string, days: number): string {
	const d = new Date(`${date}T00:00:00Z`);
	d.setUTCDate(d.getUTCDate() + days);
	return d.toISOString().slice(0, 10);
}

const round1 = (value: number) => Math.round(value * 10) / 10;

/**
 * Daily training load (TSS), fitness (CTL), fatigue (ATL) and form (TSB) for
 * the last `windowDays` days, today included. Cross-training load as
 * intervals.icu reports it shares TSS's scale and counts towards the same day.
 */
export function computeTrainingLoad(
	userId: string,
	windowDays: number,
	now = new Date(),
): TrainingLoad {
	const today = todayInTrainingTimezone(userId, now);
	const windowStart = addDays(today, 1 - windowDays);
	const warmupStart = addDays(windowStart, -WARMUP_DAYS);
	const ftp = resolveFtp(userId);

	const loadByDate = new Map<string, number>();
	const addLoad = (date: string, load: number) =>
		loadByDate.set(date, (loadByDate.get(date) ?? 0) + load);

	if (ftp) {
		for (const row of ridesStmt.all(userId, warmupStart, today)) {
			const tss = rideTss(row, ftp.watts);
			if (tss != null) addLoad(row.date, tss);
		}
	}

	let crossTrainingLoad = 0;
	let crossTrainingSessions = 0;
	let sessionsWithoutLoad = 0;
	for (const session of crossTrainingSessionRepo.loadByDate(
		userId,
		warmupStart,
		today,
	)) {
		if (session.trainingLoad == null) {
			if (session.date >= windowStart) sessionsWithoutLoad++;
			continue;
		}
		if (session.trainingLoad <= 0) continue;
		addLoad(session.date, session.trainingLoad);
		if (session.date >= windowStart) {
			crossTrainingLoad += session.trainingLoad;
			crossTrainingSessions++;
		}
	}

	const ctlAlpha = 1 - Math.exp(-1 / CTL_DAYS);
	const atlAlpha = 1 - Math.exp(-1 / ATL_DAYS);
	let ctl = 0;
	let atl = 0;
	const days: TrainingLoadDay[] = [];
	for (let date = warmupStart; date <= today; date = addDays(date, 1)) {
		const tss = loadByDate.get(date) ?? 0;
		ctl += ctlAlpha * (tss - ctl);
		atl += atlAlpha * (tss - atl);
		if (date < windowStart) continue;
		days.push({
			date,
			tss: round1(tss),
			ctl: round1(ctl),
			atl: round1(atl),
			tsb: round1(ctl - atl),
		});
	}

	const tsb = round1(ctl - atl);
	return {
		ftp,
		days,
		totalTss: Math.round(days.reduce((sum, d) => sum + d.tss, 0)),
		crossTrainingLoad: Math.round(crossTrainingLoad),
		crossTrainingSessions,
		sessionsWithoutLoad,
		current: {
			ctl: round1(ctl),
			atl: round1(atl),
			tsb,
			form: describeForm(tsb),
		},
	};
}
