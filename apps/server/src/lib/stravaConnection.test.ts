import { describe, expect, it } from "bun:test";
import {
	hasStravaWriteScope,
	parseStravaScopes,
	STRAVA_SCOPE,
} from "./stravaConnection.js";

describe("parseStravaScopes", () => {
	it("splits the space-delimited grants the token endpoint returns", () => {
		expect(parseStravaScopes("read activity:read_all activity:write")).toEqual([
			"read",
			"activity:read_all",
			"activity:write",
		]);
	});

	it("splits the comma-delimited scopes the authorize request asks for", () => {
		expect(parseStravaScopes(STRAVA_SCOPE)).toEqual([
			"read",
			"activity:read_all",
			"activity:write",
		]);
	});

	it("ignores stray separators and blank input", () => {
		expect(parseStravaScopes(" read, activity:write ")).toEqual([
			"read",
			"activity:write",
		]);
		expect(parseStravaScopes("")).toEqual([]);
		expect(parseStravaScopes(null)).toEqual([]);
	});
});

describe("hasStravaWriteScope", () => {
	it("accepts a space-delimited grant with write access", () => {
		expect(hasStravaWriteScope("read activity:read_all activity:write")).toBe(
			true,
		);
	});

	it("accepts the scope string the app requests", () => {
		expect(hasStravaWriteScope(STRAVA_SCOPE)).toBe(true);
	});

	it("rejects a read-only grant", () => {
		expect(hasStravaWriteScope("read,activity:read_all")).toBe(false);
	});

	it("rejects a missing scope, which reads as no write access", () => {
		expect(hasStravaWriteScope("")).toBe(false);
		expect(hasStravaWriteScope(null)).toBe(false);
		expect(hasStravaWriteScope(undefined)).toBe(false);
	});
});
