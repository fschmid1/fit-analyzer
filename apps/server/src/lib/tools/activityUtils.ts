import { db } from "../../db.js";
import type {
	ActivitySummary,
	Interval,
	LapMarker,
	StoredRecord,
} from "@fit-analyzer/shared";
import {
	applyRideMetrics,
	computeRideMetrics,
	type PeakPowers,
} from "../rideMetrics.js";

const getByIdStmt = db.prepare<ActivityRow, [string, string]>(
	`SELECT id, date, summary, records, laps, intervals
     FROM activities
     WHERE id = ? AND user_id = ?`,
);

const threadActivityStmt = db.prepare(
	"SELECT activity_id FROM trainer_chats WHERE id = ? AND user_id = ?",
);

export function parseUtcMidnight(dateStr: string): Date | null {
	const target = new Date(`${dateStr}T00:00:00Z`);
	return Number.isNaN(target.getTime()) ? null : target;
}

const latestOnDateStmt = db.prepare<{ id: string }, [string, string]>(
	`SELECT id FROM activities
     WHERE user_id = ? AND date = ?
     ORDER BY created_at DESC
     LIMIT 1`,
);

/** The id of the athlete's last stored ride on a date, if any. */
export function findActivityIdByDate(
	userId: string,
	date: string,
): string | null {
	return latestOnDateStmt.get(userId, date)?.id ?? null;
}

interface ActivityRow {
	id: string;
	date: string;
	summary: string;
	records: string;
	laps: string;
	intervals: string;
}

const NO_PEAK_POWERS: PeakPowers = {
	peak5s: null,
	peak30s: null,
	peak1min: null,
	peak5min: null,
	peak10min: null,
	peak20min: null,
	peak60min: null,
};

export interface ParsedActivity {
	id: string;
	date: string;
	summary: ActivitySummary;
	records: StoredRecord[];
	laps: LapMarker[];
	intervals: Interval[];
	peakPowers: PeakPowers;
}

function rowToActivity(row: ActivityRow): ParsedActivity | null {
	try {
		const summary = JSON.parse(row.summary) as ActivitySummary;
		const records = JSON.parse(row.records) as StoredRecord[];
		const laps = JSON.parse(row.laps) as LapMarker[];
		const intervals = JSON.parse(row.intervals || "[]") as Interval[];
		const metrics = computeRideMetrics(records);
		return {
			id: row.id,
			date: row.date,
			summary: applyRideMetrics(summary, metrics),
			records,
			laps,
			intervals,
			peakPowers: metrics.peakPowers ?? NO_PEAK_POWERS,
		};
	} catch {
		return null;
	}
}

export function getActivityById(
	activityId: string,
	userId: string,
): ParsedActivity | null {
	const row = getByIdStmt.get(activityId, userId);
	return row ? rowToActivity(row) : null;
}

export function resolveActivityId(
	args: Record<string, unknown>,
	context: { userId: string; threadId?: string },
): string | null {
	const explicitId =
		typeof args.activityId === "string" ? args.activityId.trim() : "";
	if (explicitId && explicitId !== "general") return explicitId;

	if (!context.threadId) return null;
	const row = threadActivityStmt.get(context.threadId, context.userId) as
		| { activity_id: string }
		| undefined;
	const threadActivityId = row?.activity_id;
	if (!threadActivityId || threadActivityId === "general") return null;
	return threadActivityId;
}
