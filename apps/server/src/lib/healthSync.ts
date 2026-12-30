import type {
	HealthSyncBody,
	HealthSyncSleep,
	HealthSyncStatus,
} from "@fit-analyzer/shared";
import type { Database } from "bun:sqlite";
import { z } from "zod";
import { db } from "../db.js";
import { createCrossTrainingSessionRepo } from "./crossTrainingSessionRepo.js";
import type { HealthDaySleep } from "./healthDay.js";
import { createHealthHistoryRepo } from "./healthHistory.js";
import { rounded } from "./healthSummary.js";
import { isRideType } from "./intervalsIcuImportAdapter.js";
import { sportName } from "./sportNames.js";

/** Uploads from Apple Health by the iOS app: checking and storing them. */

const MAX_DAYS = 100;
const MAX_WORKOUTS = 500;
/** Generous: the first look at Apple Health lists every deletion it remembers. */
const MAX_DELETED_WORKOUTS = 5000;

const DAY_MS = 24 * 60 * 60 * 1000;
const DAY_MINUTES = 24 * 60;
const WEEK_SECONDS = 7 * DAY_MINUTES * 60;

/** The day on the phone may already be tomorrow here, but no later. */
const calendarDate = z.iso
	.date()
	.refine(
		(date) =>
			date >= "2000-01-01" &&
			date <= new Date(Date.now() + DAY_MS).toISOString().slice(0, 10),
		"must not be in the future",
	);

const between = (min: number, max: number) => z.number().min(min).max(max);
/** An absent field is one without a value. */
const optional = <T extends z.ZodType>(schema: T) =>
	schema.nullish().transform((value) => value ?? null);

// The limits only catch wrong units and broken values. They are wide, because
// one value outside them turns the whole upload away.
const heartRate = between(20, 300);
const minutes = between(0, DAY_MINUTES);

const sleepSchema = z
	.object({
		durationMinutes: minutes,
		inBedMinutes: optional(between(0, 2 * DAY_MINUTES)),
		stages: optional(
			z.object({
				awakeMinutes: minutes,
				lightMinutes: minutes,
				deepMinutes: minutes,
				remMinutes: minutes,
			}),
		),
		start: z.iso.datetime({ offset: true }),
		end: z.iso.datetime({ offset: true }),
	})
	.refine((sleep) => Date.parse(sleep.start) < Date.parse(sleep.end), {
		message: "must be after start",
		path: ["end"],
	});

const dayValuesSchema = z.object({
	restingHeartRate: optional(heartRate),
	sleepHeartRate: optional(heartRate),
	morningHeartRate: optional(heartRate),
	hrvMs: optional(between(1, 1000)),
	respiratoryRate: optional(between(1, 100)),
	// Above 1, so that a fraction is not taken for a percentage.
	spo2: optional(between(30, 100)),
	temperatureC: optional(between(20, 45)),
	weightKg: optional(between(20, 500)),
	// Time in bed without any sleep is not a night.
	sleep: optional(sleepSchema).transform((sleep) =>
		sleep && Math.round(sleep.durationMinutes) > 0 ? sleep : null,
	),
});

const daySchema = dayValuesSchema.extend({
	date: calendarDate,
	cleared: z.array(dayValuesSchema.keyof()).optional(),
});

/** Swift writes UUIDs in capitals; one spelling keeps a workout one workout. */
const workoutId = z.guid().toLowerCase();

const workoutSchema = z.object({
	id: workoutId,
	sport: z
		.string()
		.regex(/^[A-Za-z]{1,40}$/)
		.refine((sport) => !isRideType(sport), "rides arrive as recordings"),
	date: calendarDate,
	startTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
	durationSeconds: between(0, WEEK_SECONDS),
	elapsedSeconds: between(0, WEEK_SECONDS),
	distanceKm: optional(between(0, 2000)),
	avgHeartRate: optional(heartRate),
	maxHeartRate: optional(heartRate),
});

const bodySchema: z.ZodType<HealthSyncBody> = z.object({
	days: z.array(daySchema).max(MAX_DAYS),
	workouts: z.array(workoutSchema).max(MAX_WORKOUTS),
	deletedWorkoutIds: z.array(workoutId).max(MAX_DELETED_WORKOUTS),
});

/** The checked body, or what is wrong with it. One bad value rejects it all. */
export function parseHealthSyncBody(
	raw: unknown,
): { body: HealthSyncBody } | { error: string } {
	const result = bodySchema.safeParse(raw);
	if (result.success) return { body: result.data };
	const [issue] = result.error.issues;
	const path = issue.path.join(".") || "body";
	return { error: `${path}: ${issue.message}` };
}

function toStoredSleep(sleep: HealthSyncSleep): HealthDaySleep {
	const { stages, inBedMinutes } = sleep;
	return {
		durationMinutes: Math.round(sleep.durationMinutes),
		efficiencyPercent:
			inBedMinutes != null && inBedMinutes > 0
				? Math.min(
						100,
						Math.round((sleep.durationMinutes / inBedMinutes) * 100),
					)
				: null,
		stages: stages && {
			awakeMinutes: Math.round(stages.awakeMinutes),
			lightMinutes: Math.round(stages.lightMinutes),
			deepMinutes: Math.round(stages.deepMinutes),
			remMinutes: Math.round(stages.remMinutes),
		},
		start: sleep.start,
		end: sleep.end,
	};
}

export function createHealthSync(database: Database) {
	const history = createHealthHistoryRepo(database);
	const sessions = createCrossTrainingSessionRepo(database);

	const status = (userId: string): HealthSyncStatus => ({
		lastSyncAt: history.lastSyncAt(userId),
		newestDate: history.newestReadinessDate(userId),
	});

	return {
		status,

		/** Store one upload, all of it or nothing. Repeating it changes nothing. */
		store: database.transaction(
			(userId: string, body: HealthSyncBody, now: Date): HealthSyncStatus => {
				for (const { date, sleep, cleared, ...values } of body.days) {
					history.merge(
						userId,
						date,
						{ ...values, sleep: sleep && toStoredSleep(sleep) },
						cleared ?? [],
						now,
					);
				}
				for (const workout of body.workouts) {
					sessions.upsert({
						userId,
						date: workout.date,
						startTime: workout.startTime,
						sport: workout.sport,
						name: sportName(workout.sport),
						durationSeconds: Math.round(workout.durationSeconds),
						elapsedSeconds: Math.round(workout.elapsedSeconds),
						distanceKm: workout.distanceKm || null,
						avgHeartRate: rounded(workout.avgHeartRate),
						maxHeartRate: rounded(workout.maxHeartRate),
						trainingLoad: null,
						kgLifted: null,
						description: null,
						tags: [],
						source: "apple-health",
						sourceActivityId: workout.id,
					});
				}
				for (const id of body.deletedWorkoutIds) {
					sessions.delete(userId, "apple-health", id);
				}
				history.markSynced(userId, now);
				return status(userId);
			},
		),
	};
}

export const healthSync = createHealthSync(db);
