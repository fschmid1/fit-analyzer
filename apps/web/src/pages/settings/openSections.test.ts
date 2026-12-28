import { describe, expect, it } from "bun:test";
import { selectSection, toggleSection } from "./openSections";

describe("open settings sections", () => {
	it("toggles rows independently, the latest one last", () => {
		expect(toggleSection(["profile"], "hae")).toEqual(["profile", "hae"]);
		expect(toggleSection(["profile", "hae"], "profile")).toEqual(["hae"]);
		expect(toggleSection(["hae"], "hae")).toEqual([]);
	});

	it("replaces only the section in the pane", () => {
		expect(selectSection(["profile"], "hae")).toEqual(["hae"]);
		expect(selectSection(["profile", "hae"], "zones")).toEqual([
			"profile",
			"zones",
		]);
		expect(selectSection(["profile", "hae"], "profile")).toEqual(["profile"]);
		expect(selectSection(["profile", "hae"], "hae")).toEqual([
			"profile",
			"hae",
		]);
	});
});
