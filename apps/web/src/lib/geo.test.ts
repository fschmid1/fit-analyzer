import { describe, expect, it } from "bun:test";
import type { ActivityRecord } from "@fit-analyzer/shared";
import { boundsOf, gradientSegments } from "./geo";
import { routePoints } from "./routePoints";

const record = (elapsedSeconds: number, lat: number | null): ActivityRecord =>
	({ elapsedSeconds, lat, lng: lat, gradient: 0 }) as ActivityRecord;

describe("routePoints", () => {
	it("reads the range as record indices when recording was paused", () => {
		const records = [
			record(0, 1),
			record(1, 2),
			record(600, 3),
			record(601, 4),
		];
		expect(routePoints(records, [2, 3]).map((p) => p.lat)).toEqual([3, 4]);
	});

	it("skips records without a position", () => {
		expect(routePoints([record(0, null), record(1, 2)])).toHaveLength(1);
	});
});

describe("gradientSegments", () => {
	const point = (lat: number, gradient: number) => ({ lat, lng: 0, gradient });

	it("draws one line per run of a colour, joined at the change", () => {
		const segments = gradientSegments([
			point(0, 0),
			point(1, 0),
			point(2, 0),
			point(3, 20),
			point(4, 20),
		]);
		expect(segments.map((s) => s.positions.map(([lat]) => lat))).toEqual([
			[0, 1, 2],
			[2, 3],
			[3, 4],
		]);
	});

	it("needs two points", () => {
		expect(gradientSegments([point(0, 0)])).toEqual([]);
	});
});

describe("boundsOf", () => {
	it("handles more points than a call can take as arguments", () => {
		const points = Array.from({ length: 1_000_000 }, (_, i) => ({
			lat: i / 100_000,
			lng: -i / 100_000,
		}));
		expect(boundsOf(points)).toEqual([
			[0, -9.99999],
			[9.99999, -0],
		]);
	});

	it("has no bounds without points", () => {
		expect(boundsOf([])).toBeNull();
	});
});
