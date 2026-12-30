import { describe, expect, it } from "bun:test";
import type { ProactiveSettings } from "@fit-analyzer/shared";
import {
	deriveCheckinPresentation,
	isQuietHours,
	isPushStale,
	plainTextExcerpt,
	pushSkipReason,
	READINESS_PUSH_BODY,
	remainingPushCap,
} from "./proactivePolicy.js";
import { localDateInTimezone, localTimeInTimezone } from "./wallClock.js";

const baseSettings: ProactiveSettings = {
	enabled: true,
	kinds: { rideDebrief: true, readiness: true, missedWorkout: true },
	push: true,
	quietStart: "22:00",
	quietEnd: "07:00",
	maxPushesPerDay: 2,
	pushOpens: "web",
};

describe("quiet hours", () => {
	it("handles wrap-around across midnight", () => {
		expect(isQuietHours("23:00", "22:00", "07:00")).toBe(true);
		expect(isQuietHours("06:59", "22:00", "07:00")).toBe(true);
		expect(isQuietHours("07:00", "22:00", "07:00")).toBe(false);
		expect(isQuietHours("21:59", "22:00", "07:00")).toBe(false);
	});

	it("handles a same-day window", () => {
		expect(isQuietHours("13:00", "12:00", "14:00")).toBe(true);
		expect(isQuietHours("14:00", "12:00", "14:00")).toBe(false);
	});

	it("treats equal start and end as disabled", () => {
		expect(isQuietHours("03:00", "07:00", "07:00")).toBe(false);
	});

	it("uses the training timezone and falls back to UTC", () => {
		const now = new Date("2026-12-16T23:30:00Z");
		expect(localTimeInTimezone(now, "Europe/Zurich")).toBe("00:30");
		expect(localTimeInTimezone(now, null)).toBe("23:30");
		expect(localTimeInTimezone(now, "Mars/Olympus")).toBe("23:30");
		expect(localDateInTimezone(now, "Europe/Zurich")).toBe("2026-12-17");
	});
});

describe("push policy", () => {
	it("computes remaining cap and staleness", () => {
		expect(remainingPushCap(2, 0)).toBe(2);
		expect(remainingPushCap(2, 2)).toBe(0);
		expect(remainingPushCap(2, 5)).toBe(0);
		const now = new Date("2026-12-16T12:00:00Z");
		expect(isPushStale("2026-12-16T01:00:00Z", now)).toBe(false);
		expect(isPushStale("2026-12-15T23:00:00Z", now)).toBe(true);
	});

	it("explains why a pending check-in is skipped", () => {
		const now = new Date("2026-12-16T12:00:00Z");
		const checkin = {
			status: "unread",
			createdAt: "2026-12-16T10:00:00Z",
		};
		expect(
			pushSkipReason({
				checkin,
				settings: baseSettings,
				kindEnabled: true,
				topic: "topic",
				now,
			}),
		).toBeNull();
		expect(
			pushSkipReason({
				checkin: { ...checkin, status: "read" },
				settings: baseSettings,
				kindEnabled: true,
				topic: "topic",
				now,
			}),
		).toBe("read");
		expect(
			pushSkipReason({
				checkin: { ...checkin, status: "dismissed" },
				settings: baseSettings,
				kindEnabled: true,
				topic: "topic",
				now,
			}),
		).toBe("dismissed");
		expect(
			pushSkipReason({
				checkin,
				settings: { ...baseSettings, enabled: false },
				kindEnabled: true,
				topic: "topic",
				now,
			}),
		).toBe("proactive_disabled");
		expect(
			pushSkipReason({
				checkin,
				settings: { ...baseSettings, push: false },
				kindEnabled: true,
				topic: "topic",
				now,
			}),
		).toBe("push_disabled");
		expect(
			pushSkipReason({
				checkin,
				settings: baseSettings,
				kindEnabled: true,
				topic: "",
				now,
			}),
		).toBe("no_topic");
		expect(
			pushSkipReason({
				checkin,
				settings: baseSettings,
				kindEnabled: false,
				topic: "topic",
				now,
			}),
		).toBe("kind_disabled");
		expect(
			pushSkipReason({
				checkin: { ...checkin, createdAt: "2026-12-15T23:00:00Z" },
				settings: baseSettings,
				kindEnabled: true,
				topic: "topic",
				now,
			}),
		).toBe("stale");
	});
});

describe("deterministic presentation", () => {
	it("derives title, action and tags per kind/subject", () => {
		const ride = deriveCheckinPresentation({
			kind: "ride_debrief",
			subject: { type: "ride", rideKey: "strava:1" },
			focus: "Threshold 4×8",
			activityId: "act-1",
		});
		expect(ride.title).toBe("Ride debrief · Threshold 4×8");
		expect(ride.action).toEqual({
			label: "Open activity",
			to: "/activity/act-1",
		});
		expect(ride.tags).toBe("bicycle,bar_chart");

		expect(
			deriveCheckinPresentation({
				kind: "ride_debrief",
				subject: { type: "ride", rideKey: "strava:1" },
				focus: "Threshold 4×8",
				activityId: null,
			}).action,
		).toBeNull();

		const readiness = deriveCheckinPresentation({
			kind: "readiness",
			subject: { type: "date", date: "2026-12-16" },
			focus: "Endurance",
		});
		expect(readiness.title).toBe("Readiness · Endurance");
		expect(readiness.action).toEqual({ label: "View plan", to: "/plan" });
		expect(readiness.tags).toBe("sleep,heart");

		expect(
			deriveCheckinPresentation({
				kind: "readiness",
				subject: { type: "date", date: "2026-12-16" },
			}).title,
		).toBe("Readiness check");

		const missed = deriveCheckinPresentation({
			kind: "missed_workout",
			subject: { type: "date", date: "2026-12-15" },
			focus: "Sweet spot",
		});
		expect(missed.title).toBe("Missed session · Sweet spot");
		expect(missed.action).toEqual({
			label: "View plan",
			to: "/plan?date=2026-12-15",
		});
		expect(missed.tags).toBe("calendar,warning");
	});

	it("truncates long focus labels and excerpts markdown bodies", () => {
		const longFocus =
			"A very long planned workout focus that keeps going and going";
		const ride = deriveCheckinPresentation({
			kind: "ride_debrief",
			subject: { type: "ride", rideKey: "strava:1" },
			focus: longFocus,
		});
		expect(ride.title.length).toBeLessThanOrEqual(
			"Ride debrief · ".length + 40,
		);
		expect(ride.title.endsWith("…")).toBe(true);

		const excerpt = plainTextExcerpt(
			"## Verdict\n- You **hit** all four efforts.\n- Next: add 30 s.",
		);
		expect(excerpt).toBe("Verdict You hit all four efforts. Next: add 30 s.");
		expect(plainTextExcerpt("x".repeat(300)).length).toBe(180);
		expect(READINESS_PUSH_BODY).toContain("readiness check-in");
	});
});
