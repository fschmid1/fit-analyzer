import { describe, expect, it } from "bun:test";
import { type ChartDataPoint, valueExtent } from "./chartHelpers";

const point = (power: number | null) =>
	({ power, heartRate: null }) as ChartDataPoint;

describe("valueExtent", () => {
	it("ignores gaps", () => {
		expect(
			valueExtent([point(null), point(120), point(80)], ["power", "heartRate"]),
		).toEqual([80, 120]);
	});

	it("is null without values", () => {
		expect(valueExtent([point(null)], ["power"])).toBeNull();
	});

	it("handles more points than a call can take as arguments", () => {
		const data = Array.from({ length: 1_000_000 }, (_, i) => point(i));
		expect(valueExtent(data, ["power"])).toEqual([0, 999_999]);
	});
});
