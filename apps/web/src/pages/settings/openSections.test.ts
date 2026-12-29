import { describe, expect, it } from "bun:test";
import { selectSection, toggleSection } from "./openSections";

describe("open settings sections", () => {
	it("toggles rows independently, the latest one last", () => {
		expect(toggleSection(["profile"], "appleHealth")).toEqual([
			"profile",
			"appleHealth",
		]);
		expect(toggleSection(["profile", "appleHealth"], "profile")).toEqual([
			"appleHealth",
		]);
		expect(toggleSection(["appleHealth"], "appleHealth")).toEqual([]);
	});

	it("replaces only the section in the pane", () => {
		expect(selectSection(["profile"], "appleHealth")).toEqual(["appleHealth"]);
		expect(selectSection(["profile", "appleHealth"], "zones")).toEqual([
			"profile",
			"zones",
		]);
		expect(selectSection(["profile", "appleHealth"], "profile")).toEqual([
			"profile",
		]);
		expect(selectSection(["profile", "appleHealth"], "appleHealth")).toEqual([
			"profile",
			"appleHealth",
		]);
	});
});
