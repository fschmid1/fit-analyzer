import { afterEach, describe, expect, it } from "bun:test";
import { formatHoursMinutes, localIsoDate, parseUtc } from "./formatters";

const originalZone = process.env.TZ;

afterEach(() => {
	process.env.TZ = originalZone ?? "UTC";
});

describe("localIsoDate", () => {
	it("uses the viewer's day, not the UTC one", () => {
		process.env.TZ = "Europe/Berlin";
		expect(localIsoDate(new Date("2026-05-10T22:30:00Z"))).toBe("2026-05-11");
	});
});

describe("parseUtc", () => {
	it("reads SQLite timestamps as UTC and keeps explicit zones", () => {
		process.env.TZ = "Europe/Berlin";
		expect(parseUtc("2026-05-10 22:30:00").toISOString()).toBe(
			"2026-05-10T22:30:00.000Z",
		);
		expect(parseUtc("2026-05-10T22:30:00+02:00").toISOString()).toBe(
			"2026-05-10T20:30:00.000Z",
		);
	});
});

it("formats hours and minutes", () => {
	expect([59, 3540, 3660].map(formatHoursMinutes)).toEqual([
		"0m",
		"59m",
		"1h 1m",
	]);
});
