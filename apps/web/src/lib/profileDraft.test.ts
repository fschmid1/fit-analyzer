import { describe, expect, it } from "bun:test";
import type { AthleteProfile } from "@fit-analyzer/shared";
import { isSameProfile, settleProfileEdits } from "./profileDraft";

const profile = (fields: object) => fields as AthleteProfile;

describe("settleProfileEdits", () => {
	it("keeps what was typed while the save was running", () => {
		const edits = profile({ ftp: 260, weightKg: 71 });
		expect(
			settleProfileEdits(edits, profile({ ftp: 260, weightKg: 70 })),
		).toEqual(profile({ weightKg: 71 }));
	});
});

describe("isSameProfile", () => {
	it("ignores the order of list fields", () => {
		expect(
			isSameProfile(
				profile({ focus: ["a", "b"] }),
				profile({ focus: ["b", "a"] }),
			),
		).toBe(true);
		expect(
			isSameProfile(profile({ focus: ["a"] }), profile({ focus: ["b"] })),
		).toBe(false);
	});
});
