import type { HealthMetric } from "./types.js";
import type { PlannedSport } from "./workoutPlan.js";

/** A planned workout in as few words as a widget has room for. */
export interface TodayWorkout {
	id: string;
	title: string;
	sport: PlannedSport;
	/** "HH:MM" wall time in the training timezone. */
	startTime: string;
	durationMinutes: number;
	/** The main effort, e.g. "4 × 8 min @ 247–273 W"; null without targets. */
	target: string | null;
}

/**
 * - `ready`: the plan was read; no workouts then means that none is planned.
 * - `not_connected`: there is no plan target to read from.
 * - `unavailable`: the plan target failed or took too long.
 */
export type TodayPlanStatus = "ready" | "not_connected" | "unavailable";

export interface TodayPlan {
	status: TodayPlanStatus;
	/** Everything planned for the day, in order, also what has started. */
	workouts: TodayWorkout[];
	/** The day after, for a widget that nobody refreshed since midnight. */
	tomorrow: TodayWorkout[];
}

/** The figures of the coach's `training_load` tool. */
export interface TodayLoad {
	/** Fitness. */
	ctl: number;
	/** Fatigue. */
	atl: number;
	/** Form. */
	tsb: number;
	/** What the form means, e.g. "balanced". */
	form: string;
}

export interface TodaySleep {
	/** The day the athlete woke up, YYYY-MM-DD. */
	date: string;
	durationMinutes: number;
	avgDurationMinutes7d: number | null;
}

/** What there is to judge the day by. It holds facts only, no score. */
export interface TodayReadiness {
	/** The newest day with sleep, resting HR or HRV, YYYY-MM-DD. */
	asOf: string | null;
	rhr: HealthMetric | null;
	hrv: HealthMetric | null;
	sleep: TodaySleep | null;
}

/** Response body for GET /api/today. */
export interface TodayResponse {
	/** The current day in the training timezone, or in UTC without one. */
	date: string;
	timezone: string | null;
	plan: TodayPlan;
	/** Null while there is nothing to compute it from. */
	load: TodayLoad | null;
	/** Null without health data. */
	readiness: TodayReadiness | null;
	unreadCheckins: number;
}
