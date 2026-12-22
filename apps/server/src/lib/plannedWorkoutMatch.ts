import type { PlanWorkout } from "@fit-analyzer/shared";

/**
 * Which planned workout a ride executed.
 *
 * The plan is the record of what the session was, so naming the ride after it
 * beats guessing a zone from average power. A workout has no id we can match
 * on, so identity is the day it is scheduled for; when the day holds more than
 * one ride, the closest start time decides.
 */

/** Planned sports that a recorded ride can execute. */
export const PLANNED_RIDE_SPORTS = new Set<PlanWorkout["sport"]>([
	"Ride",
	"VirtualRide",
]);

export function isPlannedRideSport(
	sport: PlanWorkout["sport"] | null | undefined,
): boolean {
	return sport != null && PLANNED_RIDE_SPORTS.has(sport);
}

/**
 * How far a ride may start from the planned start when the day holds several
 * rides. Plans carry a nominal time that athletes rarely hit exactly.
 */
const START_TOLERANCE_MINUTES = 3 * 60;

function minutesOfDay(startTime: string): number {
	const [hours, minutes] = startTime.split(":").map(Number);
	if (!Number.isFinite(hours) || !Number.isFinite(minutes)) return 0;
	return hours * 60 + minutes;
}

/**
 * The planned workout for a ride that started at `wallClock` ("YYYY-MM-DDTHH:MM"
 * in the training timezone), or null when the day has no ride planned.
 */
export function findPlannedWorkoutForRide(
	workouts: readonly PlanWorkout[],
	wallClock: string,
): PlanWorkout | null {
	const date = wallClock.slice(0, 10);
	const rideWorkouts = workouts.filter(
		(workout) =>
			workout.date === date && PLANNED_RIDE_SPORTS.has(workout.sport),
	);
	if (rideWorkouts.length === 0) return null;
	if (rideWorkouts.length === 1) return rideWorkouts[0];

	const rideMinute = minutesOfDay(wallClock.slice(11, 16));
	let best: PlanWorkout | null = null;
	let bestDelta = Number.POSITIVE_INFINITY;
	for (const workout of rideWorkouts) {
		const delta = Math.abs(minutesOfDay(workout.startTime) - rideMinute);
		if (delta < bestDelta) {
			best = workout;
			bestDelta = delta;
		}
	}
	return bestDelta <= START_TOLERANCE_MINUTES ? best : null;
}
