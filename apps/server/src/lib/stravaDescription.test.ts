import { describe, expect, it } from "bun:test";
import type { ActivitySummary, Interval } from "@fit-analyzer/shared";
import {
	DESCRIPTION_END_MARKER,
	DESCRIPTION_START_MARKER,
	MAX_DESCRIPTION_LENGTH,
	deriveWorkoutLabel,
	formatDuration,
	hashDescription,
	isAthleteEdited,
	mergeDescription,
	normalizeLineEndings,
	removeDescriptionBlock,
	renderDescriptionBlock,
} from "./stravaDescription.js";

function summary(overrides: Partial<ActivitySummary> = {}): ActivitySummary {
	return {
		date: "2026-12-16",
		totalTimerTime: 4500,
		totalDistanceKm: 27.7,
		avgPower: 210,
		normalizedPower: 231,
		maxPower: 600,
		avgHeartRate: 152,
		maxHeartRate: 185,
		avgCadence: 88,
		normalizedCadence: 90,
		totalWork: 902_000,
		peak1minPower: 400,
		peak5minPower: 320,
		peak20minPower: 260,
		...overrides,
	};
}

function interval(
	index: number,
	durationSeconds: number,
	avgPower: number | null,
	avgHeartRate: number | null = 155,
): Interval {
	return {
		index,
		startSeconds: index * durationSeconds,
		endSeconds: (index + 1) * durationSeconds,
		avgPower,
		normalizedPower: avgPower,
		avgHeartRate,
		avgCadence: 90,
		normalizedCadence: 92,
		duration: durationSeconds,
	};
}

function thresholdIntervals(): Interval[] {
	return [0, 1, 2, 3].map((i) => interval(i, 480, 240));
}

describe("formatDuration", () => {
	it("formats compact hours and minutes", () => {
		expect(formatDuration(4500)).toBe("1h15");
		expect(formatDuration(2700)).toBe("45m");
		expect(formatDuration(7200)).toBe("2h");
	});
});

describe("deriveWorkoutLabel", () => {
	it("names a 4×8 min threshold set with its power", () => {
		expect(
			deriveWorkoutLabel({
				summary: summary(),
				intervals: thresholdIntervals(),
				ftp: 260,
			}),
		).toBe("Threshold · 4×8 min @ 240 W");
	});

	it("names a 3×12 min tempo set", () => {
		const intervals = [0, 1, 2].map((i) => interval(i, 720, 200));
		expect(
			deriveWorkoutLabel({
				summary: summary(),
				intervals,
				ftp: 250,
			}),
		).toBe("Tempo · 3×12 min @ 200 W");
	});

	it("names a steady endurance ride from normalized power", () => {
		expect(
			deriveWorkoutLabel({
				summary: summary({ avgPower: 150, normalizedPower: 180 }),
				intervals: [],
				ftp: 250,
			}),
		).toBe("Endurance · steady @ 180 W");
	});

	it("omits the focus word when neither FTP nor max HR is known", () => {
		expect(
			deriveWorkoutLabel({
				summary: summary(),
				intervals: thresholdIntervals(),
				ftp: null,
			}),
		).toBe("4×8 min @ 240 W");
	});

	it("falls back to heart-rate zones when FTP is unknown", () => {
		expect(
			deriveWorkoutLabel({
				summary: summary({ avgHeartRate: 150 }),
				intervals: [],
				ftp: null,
				maxHr: 185,
			}),
		).toBe("Threshold · steady @ 230 W");
	});

	it("calls mixed intervals steady", () => {
		const intervals = [
			interval(0, 480, 240),
			interval(1, 180, 300),
			interval(2, 480, 240),
		];
		expect(
			deriveWorkoutLabel({
				summary: summary(),
				intervals,
				ftp: 260,
			}),
		).toBe("Threshold · steady @ 260 W");
	});

	it("names one long interval by its duration", () => {
		expect(
			deriveWorkoutLabel({
				summary: summary(),
				intervals: [interval(0, 1200, 250)],
				ftp: 260,
			}),
		).toBe("Threshold · 20 min @ 250 W");
	});
});

describe("renderDescriptionBlock", () => {
	it("renders the detailed block with CRLF and markers", () => {
		const rendered = renderDescriptionBlock({
			summary: summary(),
			intervals: thresholdIntervals(),
			ftp: 260,
			mode: "detailed",
		});

		expect(rendered.text).toBe(
			[
				DESCRIPTION_START_MARKER,
				"Threshold · 4×8 min @ 240 W",
				"1h15 · 27.7 km · NP 231 W · 902 kJ · HR 152",
				DESCRIPTION_END_MARKER,
			].join("\r\n"),
		);
		expect(rendered.text).not.toContain("\n\n");
		expect(rendered.text.length).toBeLessThan(MAX_DESCRIPTION_LENGTH);
	});

	it("renders compact with the headline only", () => {
		const rendered = renderDescriptionBlock({
			summary: summary(),
			intervals: thresholdIntervals(),
			ftp: 260,
			mode: "compact",
		});

		expect(rendered.metrics).toBeNull();
		expect(rendered.text.split("\r\n")).toEqual([
			DESCRIPTION_START_MARKER,
			"Threshold · 4×8 min @ 240 W",
			DESCRIPTION_END_MARKER,
		]);
	});

	it("omits missing metrics instead of printing null", () => {
		const rendered = renderDescriptionBlock({
			summary: summary({
				totalDistanceKm: null,
				normalizedPower: null,
				totalWork: null,
				avgHeartRate: null,
			}),
			intervals: [],
			ftp: null,
			mode: "detailed",
		});

		expect(rendered.text).toContain("1h15\r\n");
		expect(rendered.text).not.toContain("null");
		expect(rendered.text).not.toContain("km");
	});
});

describe("mergeDescription", () => {
	const rendered = renderDescriptionBlock({
		summary: summary(),
		intervals: thresholdIntervals(),
		ftp: 260,
		mode: "detailed",
	}).text;

	it("writes the block into an empty description", () => {
		expect(
			mergeDescription({ current: null, lastPublished: null, rendered }),
		).toEqual({ action: "write", text: rendered });
	});

	it("appends after athlete or uploader text without deleting it", () => {
		const result = mergeDescription({
			current: "MyWhoosh - Threshold 4x8min\r\nFelt strong.",
			lastPublished: null,
			rendered,
		});
		expect(result).toEqual({
			action: "write",
			text: `MyWhoosh - Threshold 4x8min\r\nFelt strong.\r\n\r\n${rendered}`,
		});
	});

	it("replaces our previous block in place, keeping surrounding text", () => {
		const previous = renderDescriptionBlock({
			summary: summary({ totalWork: 800_000 }),
			intervals: thresholdIntervals(),
			ftp: 260,
			mode: "detailed",
		}).text;
		const result = mergeDescription({
			current: `Before\r\n\r\n${previous}\r\n\r\nAfter`,
			lastPublished: previous,
			rendered,
		});

		expect(result).toEqual({
			action: "write",
			text: `Before\r\n\r\n${rendered}\r\n\r\nAfter`,
		});
	});

	it("matches a previous block even when the remote uses bare LF", () => {
		const previous = rendered.replace(/\r\n/g, "\n");
		const result = mergeDescription({
			current: `Intro\n\n${previous}`,
			lastPublished: rendered,
			rendered,
		});
		expect(result.action).toBe("write");
		if (result.action === "write") {
			expect(result.text).toContain("Intro\r\n\r\n");
			expect(result.text.match(/\[fit-analyzer\]/g)).toHaveLength(1);
		}
	});

	it("refuses to overwrite a block the athlete edited", () => {
		expect(
			mergeDescription({
				current: `${DESCRIPTION_START_MARKER}\r\nMy own text\r\n${DESCRIPTION_END_MARKER}`,
				lastPublished: rendered,
				rendered,
			}),
		).toEqual({ action: "skip", reason: "athlete_edited" });
	});

	it("replaces an edited block when forced", () => {
		expect(
			mergeDescription({
				current: `Before\r\n${DESCRIPTION_START_MARKER}\r\nMy own text\r\n${DESCRIPTION_END_MARKER}\r\nAfter`,
				lastPublished: rendered,
				rendered,
				force: true,
			}),
		).toEqual({
			action: "write",
			text: `Before\r\n${rendered}\r\nAfter`,
		});
	});

	it("never creates a second block across repeated publishes", () => {
		const first = mergeDescription({
			current: "Uploader text",
			lastPublished: null,
			rendered,
		});
		expect(first.action).toBe("write");
		if (first.action !== "write") return;

		const second = mergeDescription({
			current: first.text,
			lastPublished: rendered,
			rendered,
		});
		expect(second).toEqual({ action: "write", text: first.text });
	});

	it("drops the metrics line before giving up on a long description", () => {
		const longText = "x".repeat(800);
		const result = mergeDescription({
			current: longText,
			lastPublished: null,
			rendered,
		});

		expect(result.action).toBe("write");
		if (result.action === "write") {
			expect(result.text.length).toBeLessThanOrEqual(MAX_DESCRIPTION_LENGTH);
			expect(result.text).not.toContain("NP 231 W");
			expect(result.text).toContain(DESCRIPTION_END_MARKER);
		}
	});

	it("shortens the headline power before giving up on a long description", () => {
		// 840 + separator + full block is over the limit; the metrics-free block
		// is still over it, but the metrics-free headline without ` @ 250 W` fits.
		const result = mergeDescription({
			current: "x".repeat(840),
			lastPublished: null,
			rendered,
		});

		expect(result.action).toBe("write");
		if (result.action === "write") {
			expect(result.text.length).toBeLessThanOrEqual(MAX_DESCRIPTION_LENGTH);
			expect(result.text).not.toContain("NP 231 W");
			expect(result.text).not.toContain("@ 250 W");
			expect(result.text).toContain("Threshold");
			expect(result.text).toContain(DESCRIPTION_END_MARKER);
		}
	});

	it("skips rather than truncating when even the compact block does not fit", () => {
		expect(
			mergeDescription({
				current: "x".repeat(MAX_DESCRIPTION_LENGTH),
				lastPublished: null,
				rendered,
			}),
		).toEqual({ action: "skip", reason: "too_long" });
	});
});

describe("removeDescriptionBlock", () => {
	const rendered = renderDescriptionBlock({
		summary: summary(),
		intervals: thresholdIntervals(),
		ftp: 260,
		mode: "detailed",
	}).text;

	it("removes only our block", () => {
		expect(
			removeDescriptionBlock({
				current: `Before\r\n\r\n${rendered}\r\n\r\nAfter`,
				lastPublished: rendered,
			}),
		).toEqual({ action: "write", text: "Before\r\n\r\nAfter" });
	});

	it("leaves an untouched description alone", () => {
		expect(
			removeDescriptionBlock({
				current: "Only athlete text",
				lastPublished: rendered,
			}),
		).toEqual({ action: "skip", reason: "not_found" });
	});

	it("will not remove a block the athlete edited unless forced", () => {
		const current = `${DESCRIPTION_START_MARKER}\r\nMine\r\n${DESCRIPTION_END_MARKER}`;
		expect(
			removeDescriptionBlock({ current, lastPublished: rendered }),
		).toEqual({ action: "skip", reason: "athlete_edited" });
		expect(
			removeDescriptionBlock({ current, lastPublished: rendered, force: true }),
		).toEqual({ action: "write", text: "" });
	});
});

describe("isAthleteEdited", () => {
	it("detects a block that no longer matches what we published", () => {
		const published = `${DESCRIPTION_START_MARKER}\r\nA\r\n${DESCRIPTION_END_MARKER}`;
		expect(isAthleteEdited(published, published)).toBe(false);
		expect(
			isAthleteEdited(
				`${DESCRIPTION_START_MARKER}\r\nB\r\n${DESCRIPTION_END_MARKER}`,
				published,
			),
		).toBe(true);
		expect(isAthleteEdited("No block here", published)).toBe(false);
		expect(isAthleteEdited(published, null)).toBe(false);
	});
});

describe("hashDescription", () => {
	it("is stable and distinguishes content", () => {
		expect(hashDescription("a")).toBe(hashDescription("a"));
		expect(hashDescription("a")).not.toBe(hashDescription("b"));
		expect(hashDescription(null)).toBe("");
		expect(normalizeLineEndings("a\nb\r\nc")).toBe("a\r\nb\r\nc");
	});
});
