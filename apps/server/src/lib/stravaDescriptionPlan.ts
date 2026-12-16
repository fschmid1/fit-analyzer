import type { PlanWorkout } from "@fit-analyzer/shared";
import { findPlannedWorkoutForRide } from "./plannedWorkoutMatch.js";
import { getTrainingTimezone } from "./trainingTimezone.js";
import { readTrainingPlan } from "./trainingPlan.js";
import { wallClockMinute } from "./wallClock.js";

/**
 * The planned workout a ride executed, if any.
 *
 * The plan is a projection, not a stored table, so reading it costs a request
 * to intervals.icu or Google Calendar. The description is rendered on every
 * preview and publish, so a short per-user cache keeps that from turning into
 * a request per page view. A failed or slow read falls back to the stale cache
 * (or to no plan) — the block must still render without the plan.
 */

const CACHE_TTL_MS = 60_000;

/**
 * The render paths are interactive; a plan read that takes longer than this
 * loses to the ride's own label on the first render and arrives on the next.
 */
const LOAD_DEADLINE_MS = 1_500;

interface CacheEntry {
	workouts: PlanWorkout[];
	fetchedAt: number;
}

const cache = new Map<string, CacheEntry>();

async function loadPlan(
	userId: string,
	date: string,
): Promise<PlanWorkout[] | null> {
	try {
		const plan = await readTrainingPlan(userId, {
			includeStarted: true,
			window: { oldest: date, newest: date },
		});
		return plan.workouts;
	} catch (error) {
		console.warn("[strava-description] Could not read the plan:", error);
		return null;
	}
}

function withDeadline<T>(promise: Promise<T | null>): Promise<T | null> {
	return new Promise((resolve) => {
		const timer = setTimeout(() => resolve(null), LOAD_DEADLINE_MS);
		promise
			.catch(() => null)
			.then((value) => {
				clearTimeout(timer);
				resolve(value);
			});
	});
}

/**
 * The title of the planned workout this ride executed, or null when the ride
 * was unplanned (or the plan cannot be read).
 */
export async function getPlannedFocusForRide(
	userId: string,
	startTime: string | null,
): Promise<string | null> {
	if (!startTime) return null;
	const timezone = getTrainingTimezone(userId);
	if (!timezone) return null;
	const start = new Date(startTime);
	if (Number.isNaN(start.getTime())) return null;

	const wallClock = wallClockMinute(start, timezone);
	const cacheKey = `${userId}|${wallClock.slice(0, 10)}`;
	const cached = cache.get(cacheKey);
	let workouts = cached?.workouts ?? null;
	const fresh = cached != null && Date.now() - cached.fetchedAt < CACHE_TTL_MS;

	if (!fresh) {
		const loaded = await withDeadline(loadPlan(userId, wallClock.slice(0, 10)));
		if (loaded) {
			cache.set(cacheKey, { workouts: loaded, fetchedAt: Date.now() });
			workouts = loaded;
		}
	}

	if (!workouts) return null;
	const match = findPlannedWorkoutForRide(workouts, wallClock);
	return match?.focus.trim() || null;
}
