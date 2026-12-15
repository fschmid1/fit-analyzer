import { describe, expect, it } from "bun:test";
import { isAnalysisDue } from "./analysisFreshness.js";

describe("isAnalysisDue", () => {
	const today = "2026-12-08";

	it("is due for a ride today", () => {
		expect(isAnalysisDue(today, today)).toBe(true);
	});

	it("includes a ride exactly seven days old", () => {
		expect(isAnalysisDue("2026-12-01", today)).toBe(true);
	});

	it("excludes a ride eight days old", () => {
		expect(isAnalysisDue("2026-11-30", today)).toBe(false);
	});

	it("compares only the calendar day of a date with a time suffix", () => {
		expect(isAnalysisDue("2026-12-01T06:12:00", today)).toBe(true);
		expect(isAnalysisDue("2026-11-30T23:59:59", today)).toBe(false);
	});

	it("keeps a future-dated ride due", () => {
		expect(isAnalysisDue("2026-12-09", today)).toBe(true);
		expect(isAnalysisDue("2026-12-09T07:00:00", today)).toBe(true);
	});

	it("honours a custom window", () => {
		expect(isAnalysisDue("2026-11-30", today, 30)).toBe(true);
		expect(isAnalysisDue("2026-12-07", today, 0)).toBe(false);
	});

	it("leaves an unreadable date alone", () => {
		expect(isAnalysisDue("", today)).toBe(false);
		expect(isAnalysisDue("not-a-date", today)).toBe(false);
		expect(isAnalysisDue("2026-02-30", today)).toBe(false);
	});
});
