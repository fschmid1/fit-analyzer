import type {
	ActivitySummary,
	CheckinKind,
	Interval,
	LapMarker,
	PlanWorkout,
	StoredRecord,
} from "@fit-analyzer/shared";
import {
	getCoachInstructionsSettings,
	getCoachVerbositySettings,
} from "./coachSettings.js";
import { buildCoachInstructionsGuidance } from "./coachInstructionsGuidance.js";
import { buildReadOnlyPlanGuidance } from "./planGuidance.js";
import { buildReplyShapeGuidance } from "./replyShapeGuidance.js";
import { formatRideContext } from "./rideContextFormat.js";
import { formatPlanWorkoutForPrompt } from "./trainingPlan.js";
import { buildCurrentTimeText } from "./trainerBasePrompt.js";
import { buildTrainingStateGuidance } from "./trainingStateGuidance.js";

/**
 * Tools available to proactive runs. Enforced both in the definition list and
 * at execution time by createTrainerToolLoop's allowedToolNames whitelist.
 */
export const PROACTIVE_TOOL_NAMES = [
	"activity_lookup",
	"zone_analysis",
	"analyze_intervals",
	"power_curve",
	"cardiac_drift",
	"training_load",
	"trend_analysis",
	"health_data",
	"weather_history",
	"event_countdown",
	"compare_activities",
	"segment_finder",
	"ride_recommendation",
	"workout_generator",
	"record_training_note",
] as const;

export const PROACTIVE_TOOL_WHITELIST = new Set<string>(PROACTIVE_TOOL_NAMES);

const PROACTIVE_IDENTITY = [
	"You are the athlete's endurance coach writing a short proactive check-in. The athlete did not ask a question and may not have the app open.",
	"Write only the message body in markdown. The server derives the title, action link and notification tags deterministically — do not write a title or a link.",
	'Write for an athlete who did not ask: no greeting, no "I noticed that", lead with the verdict.',
	"2–4 sentences by default, with one concrete next step. Respect the athlete's Verbosity setting, but keep the check-in notification-sized.",
	"Use tools for facts not already in the prompt; never invent data. If a fact is missing, say so briefly rather than guessing.",
	"Proactive runs are read-only: never attempt to change the plan or profile. You may file genuinely new durable feedback or constraints with record_training_note only; never duplicate existing Training state.",
].join("\n");

const KIND_INSTRUCTIONS: Record<CheckinKind, string> = {
	ride_debrief:
		"Ride debrief: compare duration, intensity and intervals against the planned steps. Call out a well-executed ride plainly and do not invent a problem. Mention weather only when it materially explains heart rate or cardiac drift.",
	readiness:
		"Readiness: frame the check-in as a training adjustment, not a diagnosis — no medical claims. When metrics are clearly poor, suggest easy training or rest and say to consult a professional if they feel unwell.",
	missed_workout:
		"Missed workout: stay neutral and never guilt the athlete. Offer one practical option — move it, swap it, or let it go — and tell them they can ask in coach chat to change the plan.",
};

export interface ProactivePromptContext {
	kind: CheckinKind;
	planWorkouts: readonly PlanWorkout[];
	timezone: string | null;
	now?: Date;
}

export function buildProactiveSystemPrompt(
	userId: string,
	context: ProactivePromptContext,
): string {
	const now = context.now ?? new Date();
	const verbosity = getCoachVerbositySettings(userId);
	const instructions = getCoachInstructionsSettings(userId);
	const trainingState = buildTrainingStateGuidance(userId, now, {
		readOnly: true,
	});
	return [
		PROACTIVE_IDENTITY,
		KIND_INSTRUCTIONS[context.kind],
		buildReadOnlyPlanGuidance({
			workouts: context.planWorkouts,
			timezone: context.timezone,
		}),
		trainingState,
		buildReplyShapeGuidance(verbosity),
		"For this check-in, override the reply shape above: keep it to 2–4 sentences and one concrete next step.",
		buildCoachInstructionsGuidance(instructions),
		buildCurrentTimeText(now),
	]
		.filter(Boolean)
		.join("\n\n");
}

export function formatPlannedWorkoutDetail(workout: PlanWorkout): string {
	return formatPlanWorkoutForPrompt(workout);
}

export function buildRideDebriefUserMessage(input: {
	rideKey: string;
	activityId: string;
	rideWallClock: string;
	plannedWorkout: PlanWorkout;
	activity: {
		summary: ActivitySummary;
		records: StoredRecord[];
		laps: LapMarker[];
		intervals: Interval[];
	};
	analysisReport: string | null;
}): string {
	const parts = [
		`Ride debrief for ride ${input.rideKey} (activityId: ${input.activityId}).`,
		`Ride wall-clock start: ${input.rideWallClock}.`,
		"",
		"Planned workout:",
		formatPlannedWorkoutDetail(input.plannedWorkout),
		"",
		"Recorded ride:",
		formatRideContext(input.activityId, input.activity),
	];
	if (input.analysisReport?.trim()) {
		parts.push(
			"",
			"Stored Activity analysis report:",
			input.analysisReport.trim(),
		);
	}
	parts.push(
		"",
		"Write the short ride debrief body comparing this ride with the planned workout.",
	);
	return parts.join("\n");
}

export function buildReadinessUserMessage(input: {
	localDate: string;
	workouts: readonly PlanWorkout[];
	formattedHealthContext: string;
}): string {
	return [
		`Readiness check-in for ${input.localDate}.`,
		"",
		"Today's planned workouts:",
		...(input.workouts.length > 0
			? input.workouts.map(formatPlannedWorkoutDetail)
			: ["- (none)"]),
		"",
		"Today's fresh health context:",
		input.formattedHealthContext.trim() || "(no health details available)",
		"",
		"Write the short readiness check-in body giving a go / adjust / easy verdict for today's session.",
	].join("\n");
}

export function buildMissedWorkoutUserMessage(input: {
	localDate: string;
	workouts: readonly PlanWorkout[];
	recordedNote: string;
}): string {
	return [
		`Missed workout check-in for ${input.localDate}.`,
		"",
		"Yesterday's unmatched planned workouts:",
		...(input.workouts.length > 0
			? input.workouts.map(formatPlannedWorkoutDetail)
			: ["- (none)"]),
		"",
		`What was actually recorded that day: ${input.recordedNote || "nothing recorded."}`,
		"",
		"Write the short missed-workout check-in body offering one practical way forward (move it, swap it, or let it go).",
	].join("\n");
}
