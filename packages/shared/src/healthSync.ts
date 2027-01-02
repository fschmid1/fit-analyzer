import type { SleepStages } from "./types.js";

/**
 * What the iOS app uploads from Apple Health (`POST /api/health/sync`). The app
 * works out each day from the samples on the phone, so a day that is sent again
 * is the same day, newer.
 */

/** One night, under the calendar day it ended on. */
export interface HealthSyncSleep {
	/** Minutes asleep, over all segments of the night. */
	durationMinutes: number;
	inBedMinutes: number | null;
	stages: SleepStages | null;
	/** ISO instants. */
	start: string;
	end: string;
}

/**
 * One calendar day in the phone's timezone. Null means that Apple Health gave
 * nothing, which it also does when reading is not allowed: the server then
 * keeps what it has, unless `cleared` names the value.
 */
export interface HealthSyncDay {
	/** YYYY-MM-DD */
	date: string;
	/** Apple's own resting heart rate, the one the app shows. */
	restingHeartRate: number | null;
	/** Average heart rate while asleep. Stands in for a missing resting HR. */
	sleepHeartRate: number | null;
	/** Lowest heart rate in the 30 minutes after waking. */
	morningHeartRate: number | null;
	/** Daily average SDNN in ms. */
	hrvMs: number | null;
	respiratoryRate: number | null;
	/** Percent, 0 to 100. */
	spo2: number | null;
	/** Wrist temperature during sleep, else body temperature, in °C. */
	temperatureC: number | null;
	weightKg: number | null;
	sleep: HealthSyncSleep | null;
	/**
	 * Values the app sent before whose samples were deleted from Apple Health.
	 * Absent means none. A value that is present wins over its name here.
	 */
	cleared?: HealthSyncClearable[];
}

export type HealthSyncClearable = Exclude<
	keyof HealthSyncDay,
	"date" | "cleared"
>;

/** A finished workout other than a ride; rides arrive as recordings. */
export interface HealthSyncWorkout {
	/** The UUID Apple Health gave it. */
	id: string;
	/** An intervals.icu activity type, e.g. "WeightTraining". */
	sport: string;
	/** Day and time on the phone's clock: YYYY-MM-DD and HH:MM. */
	date: string;
	startTime: string;
	/** Without pauses. */
	durationSeconds: number;
	elapsedSeconds: number;
	distanceKm: number | null;
	avgHeartRate: number | null;
	maxHeartRate: number | null;
}

/**
 * At most 100 days, 500 workouts and 5000 deletions at once. Repeating a body
 * changes nothing. One value out of range rejects the whole body.
 */
export interface HealthSyncBody {
	days: HealthSyncDay[];
	workouts: HealthSyncWorkout[];
	/** Workouts that were deleted from Apple Health. */
	deletedWorkoutIds: string[];
}

/** Answers both the upload and `GET /api/health/sync`. */
export interface HealthSyncStatus {
	/** When the app last uploaded, or null before the first time. */
	lastSyncAt: string | null;
	/** Newest day with sleep, resting HR or HRV. */
	newestDate: string | null;
}
