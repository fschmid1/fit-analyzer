import { GENERAL_ACTIVITY_ID } from "@fit-analyzer/shared";
import type { Database } from "bun:sqlite";
import { db } from "../db.js";
import { createThreadRepo } from "./threadRepo.js";
import { findActiveTrainerStreamId } from "./trainerStreamRegistry.js";

/** Coach chat threads are throwaway and expire after 24 hours of inactivity. */
export const COACH_THREAD_TTL_MS = 24 * 60 * 60 * 1000;
export const THREAD_EXPIRY_INTERVAL_MS = 60 * 60 * 1000;

interface ExpiredThreadRow {
	id: string;
	userId: string;
}

export interface ExpireCoachThreadsOptions {
	now?: Date;
	ttlMs?: number;
	isActive?: (threadId: string) => boolean;
}

/**
 * Delete Coach threads whose last activity is older than the TTL, along with
 * their messages and unreferenced attachments. Threads with an active coach
 * run are skipped. Returns the number of deleted threads.
 */
export function expireCoachThreads(
	database: Database = db,
	options: ExpireCoachThreadsOptions = {},
): number {
	const {
		now = new Date(),
		ttlMs = COACH_THREAD_TTL_MS,
		isActive = (threadId) => findActiveTrainerStreamId(threadId) !== null,
	} = options;
	const cutoff = new Date(now.getTime() - ttlMs).toISOString();
	const rows = database
		.prepare(
			`SELECT id, user_id as userId
			   FROM trainer_chats
			  WHERE activity_id = ?
			    AND datetime(updated_at) < datetime(?)`,
		)
		.all(GENERAL_ACTIVITY_ID, cutoff) as ExpiredThreadRow[];
	if (rows.length === 0) return 0;

	const threads = createThreadRepo(database);
	let deleted = 0;
	for (const row of rows) {
		if (isActive(row.id)) continue;
		threads.delete(row.userId, row.id);
		deleted++;
	}
	return deleted;
}

/** Register the hourly expiry sweep. Returns a disposer for tests. */
export function startThreadExpiryScheduler(): () => void {
	const timer = setInterval(() => {
		try {
			const deleted = expireCoachThreads();
			if (deleted > 0) {
				console.log(
					`[thread-expiry] Deleted ${deleted} expired Coach thread(s)`,
				);
			}
		} catch (err) {
			console.error("[thread-expiry] Sweep failed:", err);
		}
	}, THREAD_EXPIRY_INTERVAL_MS);
	timer.unref?.();
	console.log("[thread-expiry] Scheduler registered (hourly, 24h TTL)");
	return () => clearInterval(timer);
}
