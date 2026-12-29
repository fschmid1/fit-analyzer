import { type IgpsportSyncResult, addDays } from "@fit-analyzer/shared";
import {
	IgpsportAuthError,
	type IgpsportWorkout,
	deleteIgpsportWorkout,
	listIgpsportWorkoutIds,
	loginToIgpsport,
	saveIgpsportWorkout,
} from "./igpsportClient.js";
import {
	deleteIgpsportConnection,
	deleteIgpsportWorkoutLink,
	getIgpsportConnection,
	getIgpsportWorkoutLinks,
	listDueIgpsportUsers,
	markIgpsportSyncFailure,
	markIgpsportSyncSuccess,
	saveIgpsportConnection,
	saveIgpsportWorkoutLink,
} from "./igpsportConnection.js";
import { icuEventToIgpsportWorkout } from "./igpsportWorkout.js";
import { listIntervalsIcuEvents } from "./intervalsIcuClient.js";
import { getIntervalsIcuConnection } from "./intervalsIcuConnection.js";
import { isIntervalsIcuRide } from "./intervalsIcuImportAdapter.js";
import { getTrainingTimezone } from "./trainingTimezone.js";
import { localDateInTimezone } from "./wallClock.js";

/**
 * Device mirror (ADR-0012): keeps the coming week of intervals.icu rides in
 * the athlete's iGPSPORT workout library, one way. It mirrors the calendar
 * itself, so the athlete's own workouts and edits are included, and it only
 * ever changes iGPSPORT workouts it created.
 */

/** Today plus the next six days: the device shows one flat, undated list. */
export const MIRROR_DAYS = 7;
const POLL_INTERVAL_MS = 5 * 60 * 1000;
const MAX_BACKOFF_MS = 60 * 60 * 1000;

/** One iGPSPORT operation per user at a time, or two passes upload twins. */
const queues = new Map<string, Promise<unknown>>();

function exclusive<T>(userId: string, task: () => Promise<T>): Promise<T> {
	const run = (queues.get(userId) ?? Promise.resolve()).then(task, task);
	queues.set(userId, run);
	const release = () => {
		if (queues.get(userId) === run) queues.delete(userId);
	};
	run.then(release, release);
	return run;
}

/** Verify a sign-in and store it. */
export function connectIgpsport(
	userId: string,
	username: string,
	password: string,
): Promise<void> {
	return exclusive(userId, async () => {
		await loginToIgpsport(username, password);
		saveIgpsportConnection(userId, username, password);
	});
}

export function disconnectIgpsport(userId: string): Promise<void> {
	return exclusive(userId, async () => deleteIgpsportConnection(userId));
}

/**
 * Run one mirror pass and record its outcome. Without `full`, iGPSPORT is only
 * contacted when the plan changed since the last pass; a full pass also
 * restores workouts that were deleted on iGPSPORT.
 */
export function syncIgpsport(
	userId: string,
	options: { full: boolean; now?: Date },
): Promise<IgpsportSyncResult> {
	const now = options.now ?? new Date();
	return exclusive(userId, async () => {
		try {
			const result = await mirrorWeek(userId, options.full, now);
			if (result.errors.length > 0) {
				recordFailure(userId, result.errors.join(" | "), false, now);
			} else {
				markIgpsportSyncSuccess(userId);
			}
			return result;
		} catch (err) {
			recordFailure(
				userId,
				(err as Error).message,
				err instanceof IgpsportAuthError,
				now,
			);
			throw err;
		}
	});
}

function recordFailure(
	userId: string,
	message: string,
	credentialsRejected: boolean,
	now: Date,
): void {
	const failures = getIgpsportConnection(userId)?.failures ?? 0;
	const backoff = Math.min(POLL_INTERVAL_MS * 2 ** failures, MAX_BACKOFF_MS);
	markIgpsportSyncFailure(userId, message, {
		credentialsRejected,
		nextAttemptAt: now.getTime() + backoff,
	});
}

interface DesiredWorkout {
	eventId: number;
	workout: IgpsportWorkout;
	contentHash: string;
}

async function readDesiredWorkouts(
	userId: string,
	now: Date,
): Promise<{ desired: DesiredWorkout[]; unsupported: string[] }> {
	const icu = getIntervalsIcuConnection(userId);
	if (!icu?.api_key) throw new Error("intervals.icu is not connected");
	const today = localDateInTimezone(now, getTrainingTimezone(userId));
	const events = await listIntervalsIcuEvents(
		icu.api_key,
		today,
		addDays(today, MIRROR_DAYS - 1),
		{ resolveTargets: true },
	);

	const desired: DesiredWorkout[] = [];
	const unsupported: string[] = [];
	for (const event of events) {
		if (event.category !== "WORKOUT" || !isIntervalsIcuRide(event)) continue;
		const workout = icuEventToIgpsportWorkout(event);
		if (!workout) {
			unsupported.push(event.name?.trim() || "Workout");
			continue;
		}
		desired.push({
			eventId: event.id,
			workout,
			contentHash: Bun.hash(JSON.stringify(workout)).toString(36),
		});
	}
	return { desired, unsupported };
}

async function mirrorWeek(
	userId: string,
	full: boolean,
	now: Date,
): Promise<IgpsportSyncResult> {
	const connection = getIgpsportConnection(userId);
	if (!connection) throw new Error("iGPSPORT is not connected");

	const { desired, unsupported } = await readDesiredWorkouts(userId, now);
	const links = new Map(
		getIgpsportWorkoutLinks(userId).map((link) => [link.eventId, link]),
	);
	const desiredIds = new Set(desired.map((d) => d.eventId));
	const stale = [...links.values()].filter((l) => !desiredIds.has(l.eventId));
	const result: IgpsportSyncResult = {
		created: 0,
		updated: 0,
		removed: 0,
		unchanged: 0,
		unsupported,
		errors: [],
	};

	const changed = desired.some(
		(d) => links.get(d.eventId)?.contentHash !== d.contentHash,
	);
	if (!full && !changed && stale.length === 0) {
		result.unchanged = desired.length;
		return result;
	}

	const token = await loginToIgpsport(connection.username, connection.password);
	const liveIds = await listIgpsportWorkoutIds(token);

	for (const { eventId, workout, contentHash } of desired) {
		const link = links.get(eventId);
		const existingId =
			link && liveIds.has(link.workoutId) ? link.workoutId : null;
		if (existingId != null && link?.contentHash === contentHash) {
			result.unchanged += 1;
			continue;
		}
		try {
			const workoutId = await saveIgpsportWorkout(token, workout, existingId);
			// Record each write at once: a crash later must not upload it again.
			saveIgpsportWorkoutLink(userId, connection.username, {
				eventId,
				workoutId,
				contentHash,
			});
			if (existingId == null) result.created += 1;
			else result.updated += 1;
		} catch (err) {
			result.errors.push(`${workout.title}: ${(err as Error).message}`);
		}
	}

	for (const { eventId, workoutId } of stale) {
		try {
			if (liveIds.has(workoutId)) {
				await deleteIgpsportWorkout(token, workoutId);
				result.removed += 1;
			}
			deleteIgpsportWorkoutLink(userId, eventId);
		} catch (err) {
			result.errors.push((err as Error).message);
		}
	}
	return result;
}

// ─── Poller ───────────────────────────────────────────────────────────────────

let timer: ReturnType<typeof setInterval> | null = null;
let ticking = false;

/** Mirror every connected athlete whose plan changed since the last pass. */
export async function runIgpsportMirrorTick(now = new Date()): Promise<void> {
	if (ticking) return;
	ticking = true;
	try {
		for (const userId of listDueIgpsportUsers(now.getTime())) {
			try {
				const r = await syncIgpsport(userId, { full: false, now });
				if (r.created + r.updated + r.removed + r.errors.length > 0) {
					console.log(
						`[igpsport] Mirror for ${userId}: ${r.created} created, ${r.updated} updated, ${r.removed} removed, ${r.errors.length} failed`,
					);
				}
			} catch (err) {
				console.error(
					`[igpsport] Mirror failed for ${userId}: ${(err as Error).message}`,
				);
			}
		}
	} finally {
		ticking = false;
	}
}

/** Start the five-minute mirror poll (idempotent) and run it once now. */
export function startIgpsportMirror(): void {
	if (timer) return;
	const tick = () =>
		void runIgpsportMirrorTick().catch((err) => {
			console.error("[igpsport] Mirror tick failed:", err);
		});
	timer = setInterval(tick, POLL_INTERVAL_MS);
	tick();
}
