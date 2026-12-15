import { describe, expect, it } from "bun:test";
import { todayInTrainingTimezone } from "./trainingToday.js";

const NOW = new Date("2026-12-15T23:30:00Z");

describe("todayInTrainingTimezone", () => {
	it("uses the athlete's training timezone, not UTC", () => {
		expect(todayInTrainingTimezone("user-a", NOW, () => "Europe/Zurich")).toBe(
			"2026-12-16",
		);
		expect(
			todayInTrainingTimezone("user-a", NOW, () => "Pacific/Auckland"),
		).toBe("2026-12-16");
	});

	it("falls back to UTC when the timezone is missing or invalid", () => {
		expect(todayInTrainingTimezone("user-a", NOW, () => null)).toBe(
			"2026-12-15",
		);
		expect(todayInTrainingTimezone("user-a", NOW, () => "Mars/Olympus")).toBe(
			"2026-12-15",
		);
	});
});
