import type { CheckinKind } from "@fit-analyzer/shared";
import { Bike, CalendarX, HeartPulse, type LucideIcon } from "lucide-react";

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

export interface ProactiveKindMeta {
	/** Singular label for a check-in card. */
	label: string;
	icon: LucideIcon;
	color: string;
}

export const PROACTIVE_KIND_META: Record<CheckinKind, ProactiveKindMeta> = {
	ride_debrief: {
		label: "Ride debrief",
		icon: Bike,
		color: "#6aa6ff",
	},
	readiness: {
		label: "Readiness",
		icon: HeartPulse,
		color: "#f472b6",
	},
	missed_workout: {
		label: "Missed workout",
		icon: CalendarX,
		color: "#f59e0b",
	},
};
