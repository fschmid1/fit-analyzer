import { describe, expect, it } from "bun:test";
import {
	isTrainingNoteType,
	isValidDateString,
	parseUntilDate,
} from "./noteInputValidation.js";

describe("isValidDateString", () => {
	it("accepts real calendar dates in YYYY-MM-DD format", () => {
		expect(isValidDateString("2026-12-15")).toBe(true);
		expect(isValidDateString("2024-02-29")).toBe(true);
	});

	it("rejects impossible calendar dates", () => {
		expect(isValidDateString("2026-13-01")).toBe(false);
		expect(isValidDateString("2026-02-31")).toBe(false);
		expect(isValidDateString("2026-00-10")).toBe(false);
	});

	it("rejects malformed values and non-strings", () => {
		expect(isValidDateString("tomorrow")).toBe(false);
		expect(isValidDateString("2026-1-5")).toBe(false);
		expect(isValidDateString("2026-12-15T00:00:00Z")).toBe(false);
		expect(isValidDateString(20261215)).toBe(false);
		expect(isValidDateString(null)).toBe(false);
		expect(isValidDateString(undefined)).toBe(false);
	});
});

describe("parseUntilDate", () => {
	it("passes through undefined and null", () => {
		expect(parseUntilDate(undefined)).toEqual({
			ok: true,
			value: undefined,
		});
		expect(parseUntilDate(null)).toEqual({ ok: true, value: null });
	});

	it("accepts valid dates", () => {
		expect(parseUntilDate("2026-12-31")).toEqual({
			ok: true,
			value: "2026-12-31",
		});
	});

	it("rejects invalid dates and non-strings", () => {
		expect(parseUntilDate("2026-13-01")).toEqual({ ok: false });
		expect(parseUntilDate("2026-02-31")).toEqual({ ok: false });
		expect(parseUntilDate("tomorrow")).toEqual({ ok: false });
		expect(parseUntilDate(123)).toEqual({ ok: false });
	});
});

describe("isTrainingNoteType", () => {
	it("accepts the three Training note types", () => {
		expect(isTrainingNoteType("constraint")).toBe(true);
		expect(isTrainingNoteType("feedback")).toBe(true);
		expect(isTrainingNoteType("narrative")).toBe(true);
	});

	it("rejects other values", () => {
		expect(isTrainingNoteType("bogus")).toBe(false);
		expect(isTrainingNoteType("")).toBe(false);
		expect(isTrainingNoteType(null)).toBe(false);
		expect(isTrainingNoteType(undefined)).toBe(false);
	});
});
