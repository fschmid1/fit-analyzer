import type { UIToolCall } from "./types.js";

/** The three kinds of Coach check-in. */
export type CheckinKind = "ride_debrief" | "readiness" | "missed_workout";

export type CheckinStatus = "unread" | "read" | "dismissed";

export type CheckinPushStatus =
	| "none"
	| "pending"
	| "sending"
	| "sent"
	| "skipped"
	| "error";

export type CheckinSubject =
	| { type: "ride"; rideKey: string }
	| { type: "date"; date: string };

export interface CheckinAction {
	label: string;
	/** In-app route, e.g. /activity/<id> or /plan?date=YYYY-MM-DD. */
	to: string;
}

/** One short coach message produced from a trigger. */
export interface CoachCheckin {
	id: string;
	kind: CheckinKind;
	title: string;
	/** Markdown written by the coach. */
	body: string;
	/** Successful non-silent Tool cards only. */
	toolCalls: UIToolCall[];
	subject: CheckinSubject;
	status: CheckinStatus;
	pushStatus: CheckinPushStatus;
	pushedAt: string | null;
	pushError: string | null;
	createdAt: string;
	/** YYYY-MM-DD in the athlete's training timezone. */
	localDate: string;
	/** Current Activity row when a ride still exists; null if deleted. */
	activityId: string | null;
	/** Primary link derived from the subject; null when omitted (deleted ride). */
	action: CheckinAction | null;
}

export interface ProactiveKinds {
	rideDebrief: boolean;
	readiness: boolean;
	missedWorkout: boolean;
}

export interface ProactiveSettings {
	enabled: boolean;
	kinds: ProactiveKinds;
	/** Push check-ins through the shared ntfy topic. */
	push: boolean;
	/** HH:MM in the training timezone. Equal times disable quiet hours. */
	quietStart: string;
	quietEnd: string;
	/** 0–5 check-ins pushed per local day. */
	maxPushesPerDay: number;
}

export interface UpdateProactiveSettingsBody {
	enabled?: boolean;
	kinds?: Partial<ProactiveKinds>;
	push?: boolean;
	quietStart?: string;
	quietEnd?: string;
	maxPushesPerDay?: number;
}

export interface CoachCheckinsResponse {
	checkins: CoachCheckin[];
	unreadCount: number;
	timezone: string;
}

export const DEFAULT_PROACTIVE_KINDS: ProactiveKinds = {
	rideDebrief: true,
	readiness: true,
	missedWorkout: true,
};

export const DEFAULT_PROACTIVE_SETTINGS: ProactiveSettings = {
	enabled: false,
	kinds: { ...DEFAULT_PROACTIVE_KINDS },
	push: true,
	quietStart: "22:00",
	quietEnd: "07:00",
	maxPushesPerDay: 2,
};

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
		"The day after a planned session with no matching training, offer a way forward.",
};

export function isCheckinKind(value: unknown): value is CheckinKind {
	return (
		value === "ride_debrief" ||
		value === "readiness" ||
		value === "missed_workout"
	);
}

/** A valid 24-hour wall-clock time "HH:MM". */
export function isQuietTime(value: unknown): value is string {
	return typeof value === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(value);
}

/** Whether a kind is enabled in the settings object. */
export function isKindEnabled(
	settings: Pick<ProactiveSettings, "kinds">,
	kind: CheckinKind,
): boolean {
	switch (kind) {
		case "ride_debrief":
			return settings.kinds.rideDebrief;
		case "readiness":
			return settings.kinds.readiness;
		case "missed_workout":
			return settings.kinds.missedWorkout;
	}
}

export function kindSettingKey(kind: CheckinKind): keyof ProactiveKinds {
	switch (kind) {
		case "ride_debrief":
			return "rideDebrief";
		case "readiness":
			return "readiness";
		case "missed_workout":
			return "missedWorkout";
	}
}
