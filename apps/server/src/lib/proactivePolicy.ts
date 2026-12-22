import type {
	CheckinKind,
	CheckinSubject,
	ProactiveSettings,
} from "@fit-analyzer/shared";
import { wallClockMinute } from "./wallClock.js";

/** How long a pending push remains worth sending. */
export const PENDING_PUSH_STALE_MS = 12 * 60 * 60 * 1000;

/**
 * Whether `localTime` ("HH:MM") falls inside the athlete's quiet hours.
 * Equal start/end disables quiet hours; a start after end wraps midnight.
 */
export function isQuietHours(
	localTime: string,
	quietStart: string,
	quietEnd: string,
): boolean {
	if (quietStart === quietEnd) return false;
	const time = localTime.slice(0, 5);
	if (quietStart < quietEnd) {
		return time >= quietStart && time < quietEnd;
	}
	return time >= quietStart || time < quietEnd;
}

/** Local wall-clock "HH:MM" in the training timezone, with UTC fallback. */
export function localTimeInTimezone(
	now: Date,
	timezone: string | null,
): string {
	const tz = timezone?.trim() || "UTC";
	try {
		return wallClockMinute(now, tz).slice(11, 16);
	} catch {
		return wallClockMinute(now, "UTC").slice(11, 16);
	}
}

/** Local date "YYYY-MM-DD" in the training timezone, with UTC fallback. */
export function localDateInTimezone(
	now: Date,
	timezone: string | null,
): string {
	const tz = timezone?.trim() || "UTC";
	try {
		return wallClockMinute(now, tz).slice(0, 10);
	} catch {
		return wallClockMinute(now, "UTC").slice(0, 10);
	}
}

/** How many check-ins may still be pushed today given the per-day cap. */
export function remainingPushCap(
	maxPushesPerDay: number,
	pushedToday: number,
): number {
	return Math.max(0, maxPushesPerDay - Math.max(0, pushedToday));
}

/** True when a pending check-in is too old to push. */
export function isPushStale(
	createdAt: string,
	now: Date,
	maxAgeMs = PENDING_PUSH_STALE_MS,
): boolean {
	const created = Date.parse(createdAt);
	if (!Number.isFinite(created)) return true;
	return now.getTime() - created > maxAgeMs;
}

function truncateFocus(focus: string | null | undefined, max = 40): string {
	const clean = (focus ?? "").replace(/\s+/g, " ").trim();
	if (!clean) return "";
	if (clean.length <= max) return clean;
	return `${clean.slice(0, max - 1).trimEnd()}…`;
}

export interface CheckinPresentationInput {
	kind: CheckinKind;
	subject: CheckinSubject;
	/** Planned workout focus, when the kind has one. */
	focus?: string | null;
	/** Current local activity row for a ride check-in, when it still exists. */
	activityId?: string | null;
}

export interface CheckinPresentation {
	title: string;
	action: { label: string; to: string } | null;
	tags: string;
}

/**
 * The single owner of deterministic check-in title, action and ntfy tags.
 * The coach writes only the body; everything the client and push need is
 * derived here from the kind and subject.
 */
export function deriveCheckinPresentation(
	input: CheckinPresentationInput,
): CheckinPresentation {
	const focus = truncateFocus(input.focus);
	switch (input.kind) {
		case "ride_debrief": {
			const title = focus ? `Ride debrief · ${focus}` : "Ride debrief";
			return {
				title,
				action: input.activityId
					? { label: "Open activity", to: `/activity/${input.activityId}` }
					: null,
				tags: "bicycle,bar_chart",
			};
		}
		case "readiness": {
			const title = focus ? `Readiness · ${focus}` : "Readiness check";
			return {
				title,
				action: { label: "View plan", to: "/plan" },
				tags: "sleep,heart",
			};
		}
		case "missed_workout": {
			const title = focus ? `Missed session · ${focus}` : "Missed session";
			const date = input.subject.type === "date" ? input.subject.date : null;
			return {
				title,
				action: {
					label: "View plan",
					to: date ? `/plan?date=${date}` : "/plan",
				},
				tags: "calendar,warning",
			};
		}
	}
}

/** Plain-text excerpt of a markdown body for notification bodies. */
export function plainTextExcerpt(body: string, max = 180): string {
	const plain = body
		.replace(/```[\s\S]*?```/g, " ")
		.replace(/`([^`]*)`/g, "$1")
		.replace(/!\[[^\]]*\]\([^)]*\)/g, " ")
		.replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
		.replace(/^#{1,6}\s+/gm, "")
		.replace(/^\s*[-*+]\s+/gm, "")
		.replace(/^\s*\d+\.\s+/gm, "")
		.replace(/[*_~>#]/g, "")
		.replace(/\s+/g, " ")
		.trim();
	if (plain.length <= max) return plain;
	return `${plain.slice(0, max - 1).trimEnd()}…`;
}

/** Readiness pushes are intentionally generic so health numbers never leave the app. */
export const READINESS_PUSH_BODY =
	"Today's readiness check-in is ready — open the app for the coach's verdict and adjustment.";

export interface PendingPushCandidate {
	id: string;
	kind: CheckinKind;
	title: string;
	body: string;
	status: string;
	createdAt: string;
}

export type PushSkipReason =
	| "read"
	| "dismissed"
	| "proactive_disabled"
	| "push_disabled"
	| "no_topic"
	| "kind_disabled"
	| "stale"
	| "daily_cap";

/**
 * Decide whether a pending check-in is eligible to push right now. Returns
 * null when eligible, otherwise the skip reason. Quiet hours are handled by
 * the caller (defer, not skip).
 */
export function pushSkipReason(input: {
	checkin: Pick<PendingPushCandidate, "status" | "createdAt">;
	settings: ProactiveSettings;
	kindEnabled: boolean;
	topic: string;
	now: Date;
}): PushSkipReason | null {
	const { checkin, settings, kindEnabled, topic, now } = input;
	if (checkin.status !== "unread") {
		return checkin.status === "read" ? "read" : "dismissed";
	}
	if (!settings.enabled) return "proactive_disabled";
	if (!settings.push) return "push_disabled";
	if (!topic.trim()) return "no_topic";
	if (!kindEnabled) return "kind_disabled";
	if (isPushStale(checkin.createdAt, now)) return "stale";
	return null;
}
