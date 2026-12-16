import { describe, expect, it } from "bun:test";
import { displayDescriptionBlock } from "./stravaDescriptionDisplay.js";

describe("displayDescriptionBlock", () => {
	it("drops the marker lines and shows the content", () => {
		const text = "[fit-analyzer]\r\nTempo · steady @ 195 W\r\n[/fit-analyzer]";
		expect(displayDescriptionBlock(text)).toBe("Tempo · steady @ 195 W");
	});

	it("keeps a metrics line intact", () => {
		const text = [
			"[fit-analyzer]",
			"Tempo · 4×8 min @ 240 W",
			"1h15 · 27.7 km · NP 231 W",
			"[/fit-analyzer]",
		].join("\r\n");
		expect(displayDescriptionBlock(text)).toBe(
			"Tempo · 4×8 min @ 240 W\n1h15 · 27.7 km · NP 231 W",
		);
	});

	it("leaves a block without markers alone", () => {
		expect(displayDescriptionBlock("Tempo · steady")).toBe("Tempo · steady");
	});

	it("does not strip text that merely resembles a marker", () => {
		const text =
			"[fit-analyzer]\nSaw [fit-analyzer] on the sign\n[/fit-analyzer]";
		expect(displayDescriptionBlock(text)).toBe(
			"Saw [fit-analyzer] on the sign",
		);
	});

	it("collapses the blank lines the markers leave behind", () => {
		const text = "[fit-analyzer]\r\n\r\nTempo · steady\r\n\r\n[/fit-analyzer]";
		expect(displayDescriptionBlock(text)).toBe("Tempo · steady");
	});
});
