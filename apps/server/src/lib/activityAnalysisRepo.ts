import type { AnalysisStatus, UIToolCall } from "@fit-analyzer/shared";
import type { Database } from "bun:sqlite";
import { db } from "../db.js";
import { serializeToolCalls } from "./messageRepo.js";

// ─── Row shapes ───────────────────────────────────────────────────────────────

interface StatusRow {
	analysis: string | null;
	analysis_status: AnalysisStatus | null;
	analysis_error: string | null;
}

interface QueuedRow {
	id: string;
	user_id: string;
}

// ─── Factory ──────────────────────────────────────────────────────────────────

export type ActivityAnalysisRepo = ReturnType<
	typeof createActivityAnalysisRepo
>;

/**
 * Resolve the effective status of an activity row. Rows that predate the
 * analysis queue carry no status: a stored report counts as done, anything
 * else as never requested.
 */
export function resolveAnalysisStatus(row: {
	analysis: string | null;
	analysis_status?: AnalysisStatus | string | null;
	analysis_error?: string | null;
}): {
	status: AnalysisStatus;
	error: string | null;
} {
	if (row.analysis_status === "queued") {
		return { status: "queued", error: null };
	}
	if (row.analysis_status === "running") {
		return { status: "running", error: null };
	}
	if (row.analysis_status === "error") {
		return { status: "error", error: row.analysis_error ?? null };
	}
	if (row.analysis_status === "done" || row.analysis) {
		return { status: "done", error: null };
	}
	return { status: "idle", error: null };
}

/**
 * Persistence for the activity-analysis lifecycle. The status lives on the
 * activity row itself, so the queue is the table: which rides are waiting
 * survives a restart without a separate jobs table.
 */
/** What a ride without a report shows after its analysis was stopped. */
export const STOPPED_MESSAGE = "The analysis was stopped";

export function createActivityAnalysisRepo(database: Database) {
	const getStmt = database.prepare(
		`SELECT analysis, analysis_status, analysis_error
		  FROM activities WHERE id = ? AND user_id = ?`,
	);

	const setStmt = database.prepare(
		`UPDATE activities
		  SET analysis_status = ?, analysis_error = ?
		  WHERE id = ? AND user_id = ?`,
	);

	const setDoneStmt = database.prepare(
		`UPDATE activities
		  SET analysis = ?, analysis_tool_calls = ?, analysis_status = 'done', analysis_error = NULL
		  WHERE id = ? AND user_id = ?`,
	);

	const setStoppedStmt = database.prepare(
		`UPDATE activities
		  SET analysis_status = CASE WHEN analysis IS NULL THEN 'error' ELSE 'done' END,
		      analysis_error = CASE WHEN analysis IS NULL THEN ? ELSE NULL END
		  WHERE id = ? AND user_id = ?`,
	);

	const listQueuedStmt = database.prepare(
		`SELECT id, user_id FROM activities
		  WHERE analysis_status = 'queued'
		  ORDER BY date DESC, created_at DESC`,
	);

	const requeueStmt = database.prepare(
		`UPDATE activities SET analysis_status = 'queued'
		  WHERE analysis_status = 'running'`,
	);

	return {
		/** The analysis state of one activity, or null when it does not exist for this user. */
		getState(
			activityId: string,
			userId: string,
		): { status: AnalysisStatus; error: string | null } | null {
			const row = getStmt.get(activityId, userId) as StatusRow | undefined;
			if (!row) return null;
			return resolveAnalysisStatus(row);
		},

		/** Put an activity in line for the coach. A previous report is kept until a new one replaces it. */
		markQueued(activityId: string, userId: string): void {
			setStmt.run("queued", null, activityId, userId);
		},

		/** Record that the coach is working on the activity right now. */
		markRunning(activityId: string, userId: string): void {
			setStmt.run("running", null, activityId, userId);
		},

		/** Store the finished report. */
		markDone(
			activityId: string,
			userId: string,
			analysis: string,
			toolCalls: UIToolCall[],
		): void {
			setDoneStmt.run(
				analysis,
				serializeToolCalls(toolCalls),
				activityId,
				userId,
			);
		},

		/** Record why the analysis did not produce a report. */
		markError(activityId: string, userId: string, error: string): void {
			setStmt.run("error", error, activityId, userId);
		},

		/**
		 * Record that the athlete stopped the run. A ride with a report goes
		 * back to it. One without stays failed rather than idle: clients start
		 * an analysis for an idle ride when it is opened, and a stop must not
		 * lead to a new run behind the athlete's back.
		 */
		markStopped(activityId: string, userId: string): void {
			setStoppedStmt.run(STOPPED_MESSAGE, activityId, userId);
		},

		/** Waiting activities, most recent ride first. */
		listQueued(): QueuedRow[] {
			return listQueuedStmt.all() as QueuedRow[];
		},

		/**
		 * Put every activity left "running" back in line. A run lives in
		 * memory, so after a restart none of them can ever finish on its
		 * own. Returns how many were requeued.
		 */
		requeueInterrupted(): number {
			return requeueStmt.run().changes;
		},
	};
}

export const activityAnalysisRepo = createActivityAnalysisRepo(db);
