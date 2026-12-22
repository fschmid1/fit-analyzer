import type { CheckinKind } from "@fit-analyzer/shared";

export const PROACTIVE_KIND_LABELS: Record<CheckinKind, string> = {
	ride_debrief: "Ride debriefs",
	readiness: "Readiness",
	missed_workout: "Missed workouts",
};

export const PROACTIVE_KIND_BLURBS: Record<CheckinKind, string> = {
	ride_debrief:
		"After a planned ride is analysed, compare it with the plan and suggest one next step.",
	readiness:
		"When fresh sleep or recovery data lands on a training day, suggest a go, adjust or easy verdict.",
	missed_workout:
		"The day after a planned workout with no matching training, offer a way forward.",
};
