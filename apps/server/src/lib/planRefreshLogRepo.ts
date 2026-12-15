import type { Database } from "bun:sqlite";
import type { PlanRefreshLogEntry, UIToolCall } from "@fit-analyzer/shared";
import { db } from "../db.js";

interface RefreshLogRow {
	id: string;
	weekKey: string;
	weekStart: string | null;
	summary: string;
	toolCalls: string;
	createdAt: string;
	updatedAt: string;
}

function parseToolCalls(raw: string): UIToolCall[] {
	try {
		const parsed = JSON.parse(raw);
		return Array.isArray(parsed) ? (parsed as UIToolCall[]) : [];
	} catch {
		return [];
	}
}

function rowToEntry(row: RefreshLogRow): PlanRefreshLogEntry {
	return {
		id: row.id,
		weekKey: row.weekKey,
		weekStart: row.weekStart,
		summary: row.summary,
		toolCalls: parseToolCalls(row.toolCalls),
		createdAt: row.createdAt,
		updatedAt: row.updatedAt,
	};
}

export interface UpsertRefreshLogInput {
	weekKey: string;
	weekStart: string | null;
	summary: string;
	toolCalls: UIToolCall[];
}

export type PlanRefreshLogRepo = ReturnType<typeof createPlanRefreshLogRepo>;

/** Persistence for the Refresh log (ADR-0008), one entry per user + Plan week. */
export function createPlanRefreshLogRepo(database: Database) {
	const selectColumns = `
		id, week_key AS weekKey, week_start AS weekStart, summary,
		tool_calls AS toolCalls, created_at AS createdAt, updated_at AS updatedAt
	`;

	const listStmt = database.prepare(
		`SELECT ${selectColumns}
		   FROM plan_refresh_log
		  WHERE user_id = ?
		  ORDER BY week_key DESC`,
	);

	const getByWeekStmt = database.prepare(
		`SELECT ${selectColumns}
		   FROM plan_refresh_log
		  WHERE user_id = ? AND week_key = ?`,
	);

	const insertStmt = database.prepare(
		`INSERT INTO plan_refresh_log
			(id, user_id, week_key, week_start, summary, tool_calls, created_at, updated_at)
		 VALUES (?, ?, ?, ?, ?, ?, datetime('now'), datetime('now'))`,
	);

	const updateStmt = database.prepare(
		`UPDATE plan_refresh_log
		    SET week_start = ?,
		        summary = ?,
		        tool_calls = ?,
		        updated_at = datetime('now')
		  WHERE id = ? AND user_id = ?`,
	);

	return {
		list(userId: string): PlanRefreshLogEntry[] {
			return (listStmt.all(userId) as RefreshLogRow[]).map(rowToEntry);
		},

		upsert(userId: string, input: UpsertRefreshLogInput): PlanRefreshLogEntry {
			return database.transaction(() => {
				const existing = getByWeekStmt.get(userId, input.weekKey) as
					| RefreshLogRow
					| undefined;
				const toolCalls = JSON.stringify(input.toolCalls);
				if (existing) {
					updateStmt.run(
						input.weekStart,
						input.summary.trim(),
						toolCalls,
						existing.id,
						userId,
					);
					const row = getByWeekStmt.get(userId, input.weekKey) as RefreshLogRow;
					return rowToEntry(row);
				}
				const id = crypto.randomUUID();
				insertStmt.run(
					id,
					userId,
					input.weekKey,
					input.weekStart,
					input.summary.trim(),
					toolCalls,
				);
				const row = getByWeekStmt.get(userId, input.weekKey) as RefreshLogRow;
				return rowToEntry(row);
			})();
		},
	};
}

export const planRefreshLogRepo = createPlanRefreshLogRepo(db);
