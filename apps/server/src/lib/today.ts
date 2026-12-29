import {
	addDays,
	formatWorkoutTarget,
	formatWorkoutTargetWatts,
	isWorkoutRepeat,
	type HealthData,
	type PlanWorkout,
	type TodayPlan,
	type TodayReadiness,
	type TodayResponse,
	type TodayWorkout,
	type TrainingPlanResponse,
	type WorkoutStep,
	type WorkoutStepItem,
} from "@fit-analyzer/shared";
import type { ResolvedHealth } from "./healthSource.js";
import {
	DEFAULT_LOAD_DAYS,
	hasTrainingLoad,
	type TrainingLoad,
} from "./trainingLoad.js";
import type { TrainingPlanReadOptions } from "./trainingPlan.js";

/**
 * The day at a glance, for places that get one short request: widgets, a
 * background refresh, a shortcut. Everything in it is computed elsewhere.
 */

/**
 * iOS gives a background refresh about 30 seconds for everything it does, so a
 * provider that takes longer than this counts as unavailable.
 */
const PROVIDER_DEADLINE_MS = 8_000;

export interface TodayDeps {
	timezone(userId: string): string | null;
	date(userId: string, now: Date): string;
	readPlan(
		userId: string,
		options: TrainingPlanReadOptions,
	): Promise<TrainingPlanResponse>;
	resolveHealth(
		userId: string,
		options: { freshDate: string },
	): Promise<Pick<ResolvedHealth, "data" | "newestDate"> | null>;
	trainingLoad(
		userId: string,
		days: number,
		now: Date,
	): Pick<TrainingLoad, "ftp" | "crossTrainingSessions" | "current">;
	unreadCheckins(userId: string): number;
	deadlineMs?: number;
}

/** Null when `work` fails or is not done in time. It is not cancelled. */
async function inTime<T>(
	label: string,
	work: Promise<T>,
	deadlineMs: number,
): Promise<T | null> {
	let timer: ReturnType<typeof setTimeout> | undefined;
	const deadline = new Promise<never>((_, reject) => {
		timer = setTimeout(
			() => reject(new Error(`No answer after ${deadlineMs} ms`)),
			deadlineMs,
		);
	});
	try {
		return await Promise.race([work, deadline]);
	} catch (err) {
		console.warn(
			`[today] ${label} is unavailable:`,
			err instanceof Error ? err.message : err,
		);
		return null;
	} finally {
		clearTimeout(timer);
	}
}

/**
 * What the workout is about: its repeated set, or else the step that loads the
 * most, which is minutes times intensity squared. The kind of a step only helps
 * to rule some out, because intervals.icu gives them all back as intervals.
 */
export function mainEffort(
	steps: WorkoutStepItem[],
	ftp: number | null,
): string | null {
	let best: { step: WorkoutStep; repeat: number } | null = null;
	let bestRank = [0, 0];
	for (const item of steps) {
		const isSet = isWorkoutRepeat(item);
		const repeat = isSet ? item.repeat : 1;
		for (const step of isSet ? item.steps : [item]) {
			if (step.kind !== "interval" || !step.target) continue;
			const load = repeat * step.durationMinutes * step.target.pct ** 2;
			const rank = [isSet ? 1 : 0, load];
			if (
				rank[0] > bestRank[0] ||
				(rank[0] === bestRank[0] && rank[1] > bestRank[1])
			) {
				best = { step, repeat };
				bestRank = rank;
			}
		}
	}
	if (!best) return null;
	const { step, repeat } = best;
	const target =
		formatWorkoutTargetWatts(step.target, ftp) ??
		formatWorkoutTarget(step.target);
	const sets = repeat > 1 ? `${repeat} × ` : "";
	return `${sets}${step.durationMinutes} min @ ${target}`;
}

function toTodayWorkout(
	workout: PlanWorkout,
	ftp: number | null,
): TodayWorkout {
	return {
		id: workout.id,
		title: workout.focus,
		sport: workout.sport,
		startTime: workout.startTime,
		durationMinutes: workout.durationMinutes,
		target: mainEffort(workout.steps, ftp),
	};
}

function toTodayPlan(
	plan: TrainingPlanResponse | null,
	date: string,
	ftp: number | null,
): TodayPlan {
	if (!plan?.connected) {
		return {
			status: plan ? "not_connected" : "unavailable",
			workouts: [],
			tomorrow: [],
		};
	}
	const on = (day: string) =>
		plan.workouts
			.filter((workout) => workout.date === day)
			.map((workout) => toTodayWorkout(workout, ftp));
	return {
		status: "ready",
		workouts: on(date),
		tomorrow: on(addDays(date, 1)),
	};
}

function toTodayReadiness(
	data: HealthData,
	asOf: string | null,
): TodayReadiness | null {
	const night = data.sleep?.recentNights.find((n) => n.durationMinutes > 0);
	if (!data.rhr && !data.hrv && !night) return null;
	return {
		asOf,
		rhr: data.rhr,
		hrv: data.hrv,
		sleep: night
			? {
					date: night.date,
					durationMinutes: night.durationMinutes,
					avgDurationMinutes7d: data.sleep?.avgDurationMinutes7d ?? null,
				}
			: null,
	};
}

export async function readToday(
	userId: string,
	deps: TodayDeps,
	now = new Date(),
): Promise<TodayResponse> {
	const date = deps.date(userId, now);
	const deadlineMs = deps.deadlineMs ?? PROVIDER_DEADLINE_MS;
	const [plan, health] = await Promise.all([
		inTime(
			"The plan",
			deps.readPlan(userId, {
				includeStarted: true,
				window: { oldest: date, newest: addDays(date, 1) },
			}),
			deadlineMs,
		),
		inTime(
			"Health data",
			deps.resolveHealth(userId, { freshDate: date }),
			deadlineMs,
		),
	]);
	const load = deps.trainingLoad(userId, DEFAULT_LOAD_DAYS, now);
	return {
		date,
		timezone: deps.timezone(userId),
		plan: toTodayPlan(plan, date, load.ftp?.watts ?? null),
		load: hasTrainingLoad(load) ? load.current : null,
		readiness: health ? toTodayReadiness(health.data, health.newestDate) : null,
		unreadCheckins: deps.unreadCheckins(userId),
	};
}
