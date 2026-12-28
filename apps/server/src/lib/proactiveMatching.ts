import type { PlanWorkout, StoredRecord } from "@fit-analyzer/shared";
import { addDays } from "@fit-analyzer/shared";
import {
	findPlannedWorkoutForRide,
	isPlannedRideSport,
} from "./plannedWorkoutMatch.js";
import { localDateInTimezone, wallClockMinute } from "./wallClock.js";
import { planSyncKey } from "./planSyncCore.js";

export { computeRideReference } from "./rideReference.js";
export type { RideReferenceSource } from "./rideReference.js";

/**
 * The ride's wall-clock start "YYYY-MM-DDTHH:MM" in the training timezone,
 * from its first record timestamp — never ActivitySummary.date, which is UTC
 * for Strava and local for intervals.icu.
 */
export function rideWallClock(
	records: readonly Pick<StoredRecord, "timestamp">[],
	timezone: string,
): string | null {
	const first = records[0]?.timestamp;
	if (!first) return null;
	const instant = new Date(first);
	if (Number.isNaN(instant.getTime())) return null;
	try {
		return wallClockMinute(instant, timezone);
	} catch {
		return null;
	}
}

export interface RideFreshness {
	wallClock: string;
	rideDate: string;
	today: string;
	isFresh: boolean;
}

/**
 * Shared ride-debrief freshness rule: the ride's wall-clock date must be today
 * or yesterday in the training timezone. Returns null for an unreadable ride.
 */
export function rideFreshness(
	records: readonly Pick<StoredRecord, "timestamp">[],
	timezone: string,
	now: Date,
): RideFreshness | null {
	const wallClock = rideWallClock(records, timezone);
	if (!wallClock) return null;
	const rideDate = wallClock.slice(0, 10);
	const today = localDateInTimezone(now, timezone);
	const yesterday = addDays(today, -1);
	return {
		wallClock,
		rideDate,
		today,
		isFresh: rideDate === today || rideDate === yesterday,
	};
}

// ─── Sport normalization / equivalence ────────────────────────────────────────

export function normalizeSportKey(sport: string): string {
	return sport.toLowerCase().replace(/[^a-z0-9]/g, "");
}

const SPORT_EQUIVALENTS: Record<string, readonly string[]> = {
	ride: [
		"ride",
		"virtualride",
		"mountainbikeride",
		"gravelride",
		"roadbikeride",
		"ebikeride",
	],
	virtualride: ["virtualride", "ride"],
	run: ["run", "trailrun", "virtualrun", "treadmillrun"],
	weighttraining: ["weighttraining", "crossfit", "strengthtraining", "workout"],
	crossfit: ["crossfit", "weighttraining"],
	yoga: ["yoga"],
	swim: ["swim", "openwaterswim", "lapswim"],
	rowing: ["rowing", "virtualrow", "row"],
	walk: ["walk"],
	hike: ["hike"],
	workout: ["workout", "weighttraining", "crossfit"],
};

/** Whether a recorded session sport satisfies a planned workout's sport. */
export function sportsEquivalent(
	plannedSport: PlanWorkout["sport"] | string,
	recordedSport: string,
): boolean {
	const planned = normalizeSportKey(plannedSport);
	const recorded = normalizeSportKey(recordedSport);
	if (planned === recorded) return true;
	return (SPORT_EQUIVALENTS[planned] ?? []).includes(recorded);
}

// ─── Missed-workout matching ──────────────────────────────────────────────────

export interface PlannedWorkoutKeyLike {
	date: string;
	startTime: string | null;
	focus: string;
}

/** Same identity Plan sync uses: date + normalized start time + focus. */
export function proactiveWorkoutKey(workout: PlannedWorkoutKeyLike): string {
	return planSyncKey(workout);
}

export interface ProactiveActivityForMatching {
	records: readonly Pick<StoredRecord, "timestamp">[];
}

export interface ProactiveSessionForMatching {
	date: string;
	sport: string;
}

/**
 * Planned workouts on `date` with no matching recorded training.
 *
 * Rides match by the ride's wall-clock date and start time. Non-rides match by
 * local date and normalized sport equivalence, and are only eligible when
 * intervals.icu is connected because it is the only source of Cross-training
 * sessions.
 */
export function findUnmatchedPlannedWorkouts(input: {
	workouts: readonly PlanWorkout[];
	date: string;
	activities: readonly ProactiveActivityForMatching[];
	sessions: readonly ProactiveSessionForMatching[];
	timezone: string;
	intervalsIcuConnected: boolean;
}): PlanWorkout[] {
	const {
		workouts,
		date,
		activities,
		sessions,
		timezone,
		intervalsIcuConnected,
	} = input;
	const dayWorkouts = workouts.filter((w) => w.date === date);
	if (dayWorkouts.length === 0) return [];

	const rideWorkouts = dayWorkouts.filter((w) => isPlannedRideSport(w.sport));
	const matchedRideKeys = new Set<string>();
	if (rideWorkouts.length > 0) {
		for (const activity of activities) {
			const wallClock = rideWallClock(activity.records, timezone);
			if (!wallClock || wallClock.slice(0, 10) !== date) continue;
			const match = findPlannedWorkoutForRide(rideWorkouts, wallClock);
			if (match) matchedRideKeys.add(proactiveWorkoutKey(match));
		}
	}

	return dayWorkouts.filter((workout) => {
		if (isPlannedRideSport(workout.sport)) {
			return !matchedRideKeys.has(proactiveWorkoutKey(workout));
		}
		if (!intervalsIcuConnected) return false;
		const matched = sessions.some(
			(session) =>
				session.date === date && sportsEquivalent(workout.sport, session.sport),
		);
		return !matched;
	});
}

export { isPlannedRideSport };
