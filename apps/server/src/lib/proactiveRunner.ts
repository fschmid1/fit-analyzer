import type {
	ActivitySummary,
	CheckinKind,
	CheckinSubject,
	Interval,
	LapMarker,
	PlanWorkout,
	StoredRecord,
	ToolDefinition,
} from "@fit-analyzer/shared";
import { addDays, isKindEnabled, isSilentToolName } from "@fit-analyzer/shared";
import { db } from "../db.js";
import { loadActivitiesInWindow } from "./proactiveActivityQueries.js";
import {
	hasHealthForLocalDate,
	resolveActiveHealthContext,
	type HealthSourceResolved,
} from "./athleteHealthContext.js";
import type { CoachTrigger, CoachTriggerRepo } from "./coachTriggerRepo.js";
import { coachTriggerRepo } from "./coachTriggerRepo.js";
import { crossTrainingSessionRepo } from "./crossTrainingSessionRepo.js";
import { getIntervalsIcuConnection } from "./intervalsIcuConnection.js";
import { getNtfyTopic } from "./notificationSettings.js";
import {
	deriveCheckinPresentation,
	localDateInTimezone,
} from "./proactivePolicy.js";
import {
	buildMissedWorkoutUserMessage,
	buildProactiveSystemPrompt,
	buildReadinessUserMessage,
	buildRideDebriefUserMessage,
	PROACTIVE_TOOL_NAMES,
	PROACTIVE_TOOL_WHITELIST,
} from "./proactivePrompts.js";
import {
	findPlannedRideForActivity,
	findUnmatchedPlannedWorkouts,
	isPlannedRideSport,
	proactiveWorkoutKey,
	rideWallClock,
} from "./proactiveMatching.js";
import type { ProactivePlanRead } from "./proactivePlanContext.js";
import { readProactivePlan } from "./proactivePlanContext.js";
import { flushPendingPushes } from "./proactivePush.js";
import {
	proactiveSettingsRepo,
	type ProactiveSettingsRepo,
} from "./proactiveSettings.js";
import type {
	ServerCoachRunOptions,
	ServerCoachRunResult,
} from "./runServerCoachRun.js";
import { runServerCoachRun } from "./runServerCoachRun.js";
import { getToolDefinitions } from "./tools/registry.js";
import { getTrainingTimezone } from "./trainingTimezone.js";

/** At most 4 model-call attempts per user per local day (constant for v1). */
export const MAX_DAILY_MODEL_ATTEMPTS = 4;
export const RETRY_BACKOFF_MS = 15 * 60 * 1000;

export interface ProactiveActivity {
	id: string;
	rideRef: string | null;
	summary: ActivitySummary;
	records: StoredRecord[];
	laps: LapMarker[];
	intervals: Interval[];
	analysis: string | null;
}

export interface ProactiveActivityForMatching {
	id: string;
	summary: ActivitySummary;
	records: StoredRecord[];
}

export interface ProactiveRunnerDeps {
	triggerRepo: CoachTriggerRepo;
	settingsRepo: ProactiveSettingsRepo;
	getTimezone: (userId: string) => string | null;
	getTopic: (userId: string) => string;
	readPlan: (
		userId: string,
		oldest: string,
		newest: string,
	) => Promise<ProactivePlanRead>;
	hasHealth: (userId: string, localDate: string, timezone: string) => boolean;
	resolveHealth: (userId: string) => Promise<HealthSourceResolved>;
	loadActivityByRideKey: (
		userId: string,
		rideKey: string,
	) => Promise<ProactiveActivity | null>;
	loadActivitiesInWindow: (
		userId: string,
		oldest: string,
		newest: string,
	) => ProactiveActivityForMatching[];
	loadSessionsInWindow: (
		userId: string,
		oldest: string,
		newest: string,
	) => Array<{
		date: string;
		sport: string;
		durationSeconds: number;
		name: string;
	}>;
	isIntervalsIcuConnected: (userId: string) => boolean;
	getTools: () => ToolDefinition[];
	buildSystemPrompt: (
		userId: string,
		context: {
			kind: CheckinKind;
			planWorkouts: readonly PlanWorkout[];
			timezone: string | null;
			now: Date;
		},
	) => string;
	runCoach: (options: ServerCoachRunOptions) => Promise<ServerCoachRunResult>;
	flushPushes: (userId: string) => Promise<void>;
	now?: () => Date;
}

interface PreparedProactiveRun {
	ok: true;
	kind: CheckinKind;
	subject: CheckinSubject;
	focus: string | null;
	planWorkouts: readonly PlanWorkout[];
	userMessage: string;
	localDate: string;
	/** For missed workouts: re-verify right before storing/pushing. */
	beforeStore?: () => Promise<{ ok: true } | { ok: false; outcome: string }>;
}

interface SkippedPreparation {
	ok: false;
	outcome: string;
}

function activityFromRow(row: {
	id: string;
	ride_ref: string | null;
	summary: string;
	records: string;
	laps: string;
	intervals: string;
	analysis: string | null;
}): ProactiveActivity {
	return {
		id: row.id,
		rideRef: row.ride_ref,
		summary: JSON.parse(row.summary) as ActivitySummary,
		records: JSON.parse(row.records) as StoredRecord[],
		laps: JSON.parse(row.laps) as LapMarker[],
		intervals: JSON.parse(row.intervals || "[]") as Interval[],
		analysis: row.analysis,
	};
}

function formatDurationSeconds(seconds: number): string {
	const minutes = Math.round(seconds / 60);
	return `${minutes} min`;
}

function formatRecordedNote(
	date: string,
	timezone: string,
	activities: ProactiveActivityForMatching[],
	sessions: Array<{
		date: string;
		sport: string;
		durationSeconds: number;
		name: string;
	}>,
): string {
	const parts: string[] = [];
	for (const activity of activities) {
		const wall = rideWallClock(activity.records, timezone);
		if (!wall || wall.slice(0, 10) !== date) continue;
		const duration = formatDurationSeconds(activity.summary.totalTimerTime);
		const power =
			activity.summary.avgPower != null
				? `, avg ${activity.summary.avgPower} W`
				: "";
		parts.push(`Ride ${duration}${power}`);
	}
	for (const session of sessions) {
		if (session.date !== date) continue;
		const name =
			session.name && session.name !== session.sport
				? ` "${session.name}"`
				: "";
		parts.push(
			`${session.sport}${name} ${formatDurationSeconds(session.durationSeconds)}`,
		);
	}
	return parts.length > 0 ? `${parts.join("; ")}.` : "nothing recorded.";
}

export type ProactiveRunner = ReturnType<typeof createProactiveRunner>;

export function createProactiveRunner(deps: ProactiveRunnerDeps) {
	const now = () => deps.now?.() ?? new Date();

	async function prepareRideDebrief(
		trigger: CoachTrigger,
		nowDate: Date,
		timezone: string | null,
	): Promise<PreparedProactiveRun | SkippedPreparation> {
		const rideKey =
			typeof trigger.payload.rideKey === "string"
				? trigger.payload.rideKey
				: null;
		if (!rideKey) return { ok: false, outcome: "invalid_payload" };
		const activity = await deps.loadActivityByRideKey(trigger.userId, rideKey);
		if (!activity) return { ok: false, outcome: "activity_not_found" };
		const tz = timezone ?? "UTC";
		const wallClock = rideWallClock(activity.records, tz);
		if (!wallClock) return { ok: false, outcome: "invalid_ride" };
		const rideDate = wallClock.slice(0, 10);
		const today = localDateInTimezone(nowDate, tz);
		const yesterday = addDays(today, -1);
		if (rideDate !== today && rideDate !== yesterday) {
			return { ok: false, outcome: "stale_ride" };
		}
		const planRead = await deps.readPlan(
			trigger.userId,
			addDays(rideDate, -1),
			addDays(rideDate, 1),
		);
		if (!planRead.ok) {
			return {
				ok: false,
				outcome:
					planRead.reason === "provider_error"
						? "plan_provider_error"
						: planRead.reason,
			};
		}
		const planned = findPlannedRideForActivity(
			planRead.plan.workouts,
			wallClock,
		);
		if (!planned) return { ok: false, outcome: "unplanned_ride" };
		return {
			ok: true,
			kind: "ride_debrief",
			subject: { type: "ride", rideKey },
			focus: planned.focus,
			planWorkouts: planRead.plan.workouts,
			localDate: today,
			userMessage: buildRideDebriefUserMessage({
				rideKey,
				activityId: activity.id,
				rideWallClock: wallClock,
				plannedWorkout: planned,
				activity: {
					summary: activity.summary,
					records: activity.records,
					laps: activity.laps,
					intervals: activity.intervals,
				},
				analysisReport: activity.analysis,
			}),
		};
	}

	async function prepareReadiness(
		trigger: CoachTrigger,
		nowDate: Date,
		timezone: string | null,
	): Promise<PreparedProactiveRun | SkippedPreparation> {
		const date =
			typeof trigger.payload.date === "string" ? trigger.payload.date : null;
		if (!date) return { ok: false, outcome: "invalid_payload" };
		const tz = timezone ?? "UTC";
		const today = localDateInTimezone(nowDate, tz);
		if (date !== today) return { ok: false, outcome: "stale" };
		const planRead = await deps.readPlan(trigger.userId, today, today);
		if (!planRead.ok) return { ok: false, outcome: "plan_unavailable" };
		const todayWorkouts = planRead.plan.workouts.filter(
			(w) => w.date === today,
		);
		if (todayWorkouts.length === 0) {
			return { ok: false, outcome: "no_planned_workout" };
		}
		if (!deps.hasHealth(trigger.userId, today, tz)) {
			return { ok: false, outcome: "no_health" };
		}
		const health = await deps.resolveHealth(trigger.userId);
		if (
			!health.context ||
			!health.formatted.trim() ||
			health.newestRelevantDate !== today
		) {
			return { ok: false, outcome: "no_health" };
		}
		return {
			ok: true,
			kind: "readiness",
			subject: { type: "date", date: today },
			focus: todayWorkouts[0]?.focus ?? null,
			planWorkouts: planRead.plan.workouts,
			localDate: today,
			userMessage: buildReadinessUserMessage({
				localDate: today,
				workouts: todayWorkouts,
				formattedHealthContext: health.formatted,
			}),
		};
	}

	async function verifyMissedWorkout(
		trigger: CoachTrigger,
		timezone: string | null,
	): Promise<
		| {
				ok: true;
				workout: PlanWorkout;
				unmatched: PlanWorkout[];
				planWorkouts: readonly PlanWorkout[];
				date: string;
				recordedNote: string;
		  }
		| { ok: false; outcome: string }
	> {
		const date =
			typeof trigger.payload.date === "string" ? trigger.payload.date : null;
		const workoutKey =
			typeof trigger.payload.workoutKey === "string"
				? trigger.payload.workoutKey
				: null;
		if (!date || !workoutKey) return { ok: false, outcome: "invalid_payload" };
		const tz = timezone ?? "UTC";
		const planRead = await deps.readPlan(
			trigger.userId,
			date,
			addDays(date, 1),
		);
		if (!planRead.ok) return { ok: false, outcome: "plan_unavailable" };
		const workout = planRead.plan.workouts.find(
			(w) => w.date === date && proactiveWorkoutKey(w) === workoutKey,
		);
		if (!workout) return { ok: false, outcome: "workout_changed" };
		const intervalsConnected = deps.isIntervalsIcuConnected(trigger.userId);
		const activities = deps.loadActivitiesInWindow(
			trigger.userId,
			addDays(date, -1),
			addDays(date, 1),
		);
		const sessions = deps.loadSessionsInWindow(
			trigger.userId,
			addDays(date, -1),
			addDays(date, 1),
		);
		const unmatched = findUnmatchedPlannedWorkouts({
			workouts: planRead.plan.workouts,
			date,
			activities,
			sessions,
			timezone: tz,
			intervalsIcuConnected: intervalsConnected,
		});
		const stillUnmatched = unmatched.some(
			(w) => proactiveWorkoutKey(w) === workoutKey,
		);
		if (!stillUnmatched) {
			// Non-ride checks are only eligible with intervals.icu connected.
			if (!isPlannedRideSport(workout.sport) && !intervalsConnected) {
				return { ok: false, outcome: "intervals_not_connected" };
			}
			return { ok: false, outcome: "completed_late" };
		}
		return {
			ok: true,
			workout,
			unmatched,
			planWorkouts: planRead.plan.workouts,
			date,
			recordedNote: formatRecordedNote(date, tz, activities, sessions),
		};
	}

	async function prepareMissedWorkout(
		trigger: CoachTrigger,
		nowDate: Date,
		timezone: string | null,
	): Promise<PreparedProactiveRun | SkippedPreparation> {
		const verified = await verifyMissedWorkout(trigger, timezone);
		if (!verified.ok) return verified;
		const tz = timezone ?? "UTC";
		const today = localDateInTimezone(nowDate, tz);
		return {
			ok: true,
			kind: "missed_workout",
			subject: { type: "date", date: verified.date },
			focus: verified.workout.focus,
			planWorkouts: verified.planWorkouts,
			localDate: today,
			userMessage: buildMissedWorkoutUserMessage({
				localDate: verified.date,
				workouts: verified.unmatched,
				recordedNote: verified.recordedNote,
			}),
			beforeStore: async () => {
				const again = await verifyMissedWorkout(trigger, timezone);
				return again.ok ? { ok: true } : { ok: false, outcome: again.outcome };
			},
		};
	}

	async function runTrigger(trigger: CoachTrigger): Promise<void> {
		const nowDate = now();
		const nowIso = nowDate.toISOString();
		const skip = (outcome: string) => {
			deps.triggerRepo.markSkipped(trigger.id, outcome, nowIso);
			console.log(
				`[proactive] Skipped ${trigger.kind} trigger ${trigger.id} for ${trigger.userId}: ${outcome}`,
			);
		};

		const settings = deps.settingsRepo.get(trigger.userId);
		if (!settings.enabled) return skip("disabled");
		if (!isKindEnabled(settings, trigger.kind)) {
			return skip("kind_disabled");
		}
		const timezone = deps.getTimezone(trigger.userId);

		let prepared: PreparedProactiveRun | SkippedPreparation;
		if (trigger.kind === "ride_debrief") {
			prepared = await prepareRideDebrief(trigger, nowDate, timezone);
		} else if (trigger.kind === "readiness") {
			prepared = await prepareReadiness(trigger, nowDate, timezone);
		} else {
			prepared = await prepareMissedWorkout(trigger, nowDate, timezone);
		}
		if (!prepared.ok) return skip(prepared.outcome);

		const systemPrompt = deps.buildSystemPrompt(trigger.userId, {
			kind: prepared.kind,
			planWorkouts: prepared.planWorkouts,
			timezone,
			now: nowDate,
		});
		const tools = deps
			.getTools()
			.filter((tool) => PROACTIVE_TOOL_WHITELIST.has(tool.name));

		const result = await deps.runCoach({
			userId: trigger.userId,
			systemPrompt,
			messages: [{ role: "user", content: prepared.userMessage }],
			tools,
			allowedToolNames: [...PROACTIVE_TOOL_NAMES],
			beforeProvider: () =>
				deps.triggerRepo.consumeDailyCap(
					trigger.userId,
					prepared.localDate,
					MAX_DAILY_MODEL_ATTEMPTS,
				),
		});

		if (!result.ok) {
			if (result.reason === "missing_api_key") {
				return skip("missing_api_key");
			}
			if (result.reason === "daily_cap") {
				return skip("daily_cap");
			}
			const outcome = result.reason;
			if (trigger.attempts < 2) {
				const nextAttemptAt = new Date(
					nowDate.getTime() + RETRY_BACKOFF_MS,
				).toISOString();
				deps.triggerRepo.scheduleRetry(trigger.id, outcome, nextAttemptAt);
				console.warn(
					`[proactive] ${trigger.kind} trigger ${trigger.id} failed (${outcome}); retrying at ${nextAttemptAt}`,
				);
			} else {
				deps.triggerRepo.markFailed(trigger.id, outcome, nowIso);
				console.error(
					`[proactive] ${trigger.kind} trigger ${trigger.id} failed permanently: ${outcome}`,
				);
			}
			return;
		}

		const text = result.text.trim();
		if (!text) {
			if (trigger.attempts < 2) {
				const nextAttemptAt = new Date(
					nowDate.getTime() + RETRY_BACKOFF_MS,
				).toISOString();
				deps.triggerRepo.scheduleRetry(
					trigger.id,
					"empty_reply",
					nextAttemptAt,
				);
			} else {
				deps.triggerRepo.markFailed(trigger.id, "empty_reply", nowIso);
			}
			return;
		}

		// Re-check settings after the model call: disabling proactive/kind
		// mid-flight skips storing the check-in.
		const latestSettings = deps.settingsRepo.get(trigger.userId);
		if (!latestSettings.enabled) return skip("disabled");
		if (!isKindEnabled(latestSettings, trigger.kind)) {
			return skip("kind_disabled");
		}
		if (prepared.beforeStore) {
			const recheck = await prepared.beforeStore();
			if (!recheck.ok) return skip(recheck.outcome);
		}

		const toolCalls = result.toolCalls.filter(
			(tc) => tc.status === "done" && !isSilentToolName(tc.name),
		);
		const presentation = deriveCheckinPresentation({
			kind: prepared.kind,
			subject: prepared.subject,
			focus: prepared.focus,
		});
		const pushStatus =
			latestSettings.push && deps.getTopic(trigger.userId).trim()
				? "pending"
				: "none";
		const checkinId = crypto.randomUUID();
		const createdAt = now().toISOString();
		deps.triggerRepo.completeTriggerWithCheckin(
			{
				id: checkinId,
				triggerId: trigger.id,
				userId: trigger.userId,
				kind: prepared.kind,
				title: presentation.title,
				body: text,
				toolCalls,
				subject: prepared.subject,
				pushStatus,
				createdAt,
			},
			createdAt,
		);

		try {
			await deps.flushPushes(trigger.userId);
		} catch (error) {
			console.error(
				`[proactive] Push flush failed after check-in ${checkinId}:`,
				error,
			);
		}
		console.log(
			`[proactive] Stored ${prepared.kind} check-in ${checkinId} for ${trigger.userId}`,
		);
	}

	async function run(trigger: CoachTrigger): Promise<void> {
		try {
			await runTrigger(trigger);
		} catch (error) {
			const message = error instanceof Error ? error.message : String(error);
			console.error(`[proactive] Trigger ${trigger.id} threw:`, error);
			try {
				deps.triggerRepo.markFailed(trigger.id, `internal_error: ${message}`);
			} catch (markError) {
				console.error("[proactive] Failed to mark trigger failed:", markError);
			}
		}
	}

	return { runTrigger: run, run };
}

function defaultLoadActivityByRideKey(
	userId: string,
	rideKey: string,
): Promise<ProactiveActivity | null> {
	const row = db
		.prepare(
			`SELECT id, ride_ref, summary, records, laps, intervals, analysis
			   FROM activities WHERE user_id = ? AND ride_ref = ?
			   ORDER BY created_at DESC LIMIT 1`,
		)
		.get(userId, rideKey) as
		| {
				id: string;
				ride_ref: string | null;
				summary: string;
				records: string;
				laps: string;
				intervals: string;
				analysis: string | null;
		  }
		| undefined;
	return Promise.resolve(row ? activityFromRow(row) : null);
}

function defaultLoadActivitiesInWindow(
	userId: string,
	oldest: string,
	newest: string,
): ProactiveActivityForMatching[] {
	return loadActivitiesInWindow(db, userId, oldest, newest);
}

export const proactiveRunner = createProactiveRunner({
	triggerRepo: coachTriggerRepo,
	settingsRepo: proactiveSettingsRepo,
	getTimezone: getTrainingTimezone,
	getTopic: getNtfyTopic,
	readPlan: readProactivePlan,
	hasHealth: hasHealthForLocalDate,
	resolveHealth: resolveActiveHealthContext,
	loadActivityByRideKey: defaultLoadActivityByRideKey,
	loadActivitiesInWindow: defaultLoadActivitiesInWindow,
	loadSessionsInWindow: (userId, oldest, newest) =>
		crossTrainingSessionRepo.listInRange(userId, oldest, newest).map((s) => ({
			date: s.date,
			sport: s.sport,
			durationSeconds: s.durationSeconds,
			name: s.name,
		})),
	isIntervalsIcuConnected: (userId) => {
		const connection = getIntervalsIcuConnection(userId);
		return Boolean(connection?.api_key) && connection?.key_valid !== 0;
	},
	getTools: getToolDefinitions,
	buildSystemPrompt: buildProactiveSystemPrompt,
	runCoach: runServerCoachRun,
	flushPushes: flushPendingPushes,
});
