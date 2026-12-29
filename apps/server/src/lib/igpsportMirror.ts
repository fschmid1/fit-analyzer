import { type IgpsportSyncResult, addDays } from "@fit-analyzer/shared";
import {
	IgpsportAuthError,
	type IgpsportLibraryEntry,
	IgpsportRefusedError,
	type IgpsportWorkout,
	deleteIgpsportWorkout,
	listIgpsportWorkouts,
	loginToIgpsport,
	saveIgpsportWorkout,
} from "./igpsportClient.js";
import {
	type IgpsportPendingCreate,
	deleteIgpsportConnection,
	forgetIgpsportEvent,
	getIgpsportAttempts,
	getIgpsportConnection,
	getIgpsportWorkoutLinks,
	listDueIgpsportUsers,
	markIgpsportSyncFailure,
	markIgpsportSyncSuccess,
	saveIgpsportAttemptFailure,
	saveIgpsportConnection,
	saveIgpsportPendingCreate,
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
/** Stands in for the content hash when the attempt was to delete a workout. */
const DELETED = "";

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
			// Workouts that failed back off one by one, so the pass still counts.
			markIgpsportSyncSuccess(userId);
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

function backoff(previousFailures: number): number {
	return Math.min(POLL_INTERVAL_MS * 2 ** previousFailures, MAX_BACKOFF_MS);
}

function recordFailure(
	userId: string,
	message: string,
	credentialsRejected: boolean,
	now: Date,
): void {
	const failures = getIgpsportConnection(userId)?.failures ?? 0;
	markIgpsportSyncFailure(userId, message, {
		credentialsRejected,
		nextAttemptAt: now.getTime() + backoff(failures),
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
	const { username } = connection;

	const { desired, unsupported } = await readDesiredWorkouts(userId, now);
	const links = new Map(
		getIgpsportWorkoutLinks(userId).map((link) => [link.eventId, link]),
	);
	const attempts = new Map(
		getIgpsportAttempts(userId).map((attempt) => [attempt.eventId, attempt]),
	);
	const result: IgpsportSyncResult = {
		created: 0,
		updated: 0,
		removed: 0,
		unchanged: 0,
		unsupported,
		errors: [],
	};

	// An open attempt counts as work even if the hash matches the link: a write
	// that reported a failure may still have reached iGPSPORT.
	const isWritten = (d: DesiredWorkout) =>
		links.get(d.eventId)?.contentHash === d.contentHash &&
		!attempts.has(d.eventId);
	const isDue = (eventId: number, contentHash: string) => {
		const attempt = attempts.get(eventId);
		return (
			full ||
			attempt?.contentHash !== contentHash ||
			attempt.nextAttemptAt <= now.getTime()
		);
	};
	const recordAttempt = (
		eventId: number,
		hash: string,
		err: unknown,
		title?: string,
	) => {
		const { message } = err as Error;
		const error = title ? `${title}: ${message}` : message;
		const attempt = attempts.get(eventId);
		const failures = attempt?.contentHash === hash ? attempt.failures : 0;
		saveIgpsportAttemptFailure(userId, username, {
			eventId,
			contentHash: hash,
			failures: failures + 1,
			nextAttemptAt: now.getTime() + backoff(failures),
			error,
			refused: err instanceof IgpsportRefusedError,
		});
		result.errors.push(error);
	};

	const desiredIds = new Set(desired.map((d) => d.eventId));
	const stale: number[] = [];
	for (const eventId of new Set([...links.keys(), ...attempts.keys()])) {
		if (desiredIds.has(eventId)) continue;
		if (links.has(eventId) || attempts.get(eventId)?.pendingCreate) {
			stale.push(eventId);
		} else {
			// Its upload was refused, so there is nothing on iGPSPORT to remove.
			forgetIgpsportEvent(userId, eventId);
		}
	}

	if (
		!full &&
		!desired.some((d) => !isWritten(d) && isDue(d.eventId, d.contentHash)) &&
		!stale.some((eventId) => isDue(eventId, DELETED))
	) {
		result.unchanged = desired.filter(isWritten).length;
		return result;
	}

	const session = await loginToIgpsport(username, connection.password);
	const library = await listIgpsportWorkouts(session);

	// Adopt what earlier creates left behind before anything else is written.
	for (const { eventId, pendingCreate } of [...attempts.values()]) {
		if (!pendingCreate) continue;
		const linked = new Set([...links.values()].map((l) => l.workoutId));
		const workoutId = findLostCreate(library, pendingCreate, linked);
		if (workoutId == null) continue;
		const { contentHash } = pendingCreate;
		const link = { eventId, workoutId, contentHash };
		saveIgpsportWorkoutLink(userId, username, link);
		links.set(eventId, link);
		attempts.delete(eventId);
	}

	for (const d of desired) {
		const { eventId, workout, contentHash } = d;
		const link = links.get(eventId);
		const existingId =
			link && library.has(link.workoutId) ? link.workoutId : null;
		if (existingId != null && isWritten(d)) {
			result.unchanged += 1;
			continue;
		}
		if (!isDue(eventId, contentHash)) continue;
		const { title, totalTime } = workout;
		try {
			if (existingId == null) {
				saveIgpsportPendingCreate(userId, username, eventId, {
					title,
					totalTime,
					contentHash,
					// While an earlier create is unresolved, its result may since have
					// appeared in the library, so its own snapshot stays the reference.
					knownIds: attempts.get(eventId)?.pendingCreate?.knownIds ?? [
						...library.keys(),
					],
				});
			}
			const workoutId = await saveIgpsportWorkout(session, workout, existingId);
			// Record each write at once: a crash later must not upload it again.
			saveIgpsportWorkoutLink(userId, username, {
				eventId,
				workoutId,
				contentHash,
			});
			library.set(workoutId, { title, totalTime });
			if (existingId == null) result.created += 1;
			else result.updated += 1;
		} catch (err) {
			recordAttempt(eventId, contentHash, err, title);
		}
	}

	for (const eventId of stale) {
		if (!isDue(eventId, DELETED)) continue;
		const workoutId = links.get(eventId)?.workoutId;
		try {
			if (workoutId != null && library.has(workoutId)) {
				await deleteIgpsportWorkout(session, workoutId);
				result.removed += 1;
			}
			forgetIgpsportEvent(userId, eventId);
		} catch (err) {
			recordAttempt(eventId, DELETED, err);
		}
	}
	return result;
}

/**
 * The workout a create left in the library although its reply never arrived.
 * Anything that was there before, or differs in title or length, is the
 * athlete's own and must not be touched.
 */
function findLostCreate(
	library: Map<number, IgpsportLibraryEntry>,
	pending: IgpsportPendingCreate,
	linked: Set<number>,
): number | null {
	const known = new Set(pending.knownIds);
	for (const [id, { title, totalTime }] of library) {
		if (
			!known.has(id) &&
			!linked.has(id) &&
			title.trim() === pending.title.trim() &&
			totalTime === pending.totalTime
		) {
			return id;
		}
	}
	return null;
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
