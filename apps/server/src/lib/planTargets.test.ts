import { afterEach, describe, expect, it, mock, setSystemTime } from "bun:test";
import { tmpdir } from "node:os";
import type { CalendarEventBody } from "./googleCalendarSync.js";

// `db` reads its path at import time.
process.env.DB_PATH = `${tmpdir()}/plan-targets-test-${crypto.randomUUID()}.db`;

const START = Date.parse("2026-01-01T08:00:00Z");
const SLOW_WRITE_MS = 20_000;
const written: { at: number; event: CalendarEventBody }[] = [];

mock.module("./googleCalendarConnection.js", () => ({
	getGoogleConnection: () => ({ calendarId: "cal", tz: "UTC" }),
	getCalendarContext: async () => ({
		accessToken: "t",
		calendarId: "cal",
		timezone: "UTC",
	}),
}));
mock.module("./googleCalendarClient.js", () => ({
	listUpcomingEvents: async () => [],
	insertEvent: async (_t: string, _c: string, event: CalendarEventBody) => {
		written.push({ at: Date.now(), event });
		setSystemTime(Date.now() + SLOW_WRITE_MS);
	},
	patchEvent: async () => {},
	deleteEvent: async () => {},
}));

const { syncPlanAcrossTargets } = await import("./planTargets.js");
const { toPlanWorkout } = await import("./googleCalendarSync.js");

afterEach(() => {
	setSystemTime();
});

describe("Google plan sync", () => {
	it("stamps every event with its own write time, so a slow batch is not an edit", async () => {
		setSystemTime(START);
		const result = await syncPlanAcrossTargets(
			"u",
			["2026-01-05", "2026-01-06", "2026-01-07"].map((date) => ({
				date,
				startTime: "17:00",
				durationMinutes: 60,
				focus: "Endurance",
				description: null,
			})),
		);
		expect(result.errors).toEqual([]);
		expect(written).toHaveLength(3);
		for (const { at, event } of written) {
			const stored = {
				...event,
				id: "e",
				updated: new Date(at + 500).toISOString(),
			};
			expect(toPlanWorkout(stored, "UTC", new Date(START))?.edited).toBe(false);
		}
	});
});
