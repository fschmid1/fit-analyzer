import { describe, expect, it } from "bun:test";
import { isSameJson } from "./iosFixture";

describe("isSameJson", () => {
	const ride = { distance: 6543.210987654321, grades: [0.1, 4], name: "A" };

	it("ignores the last digits of numbers", () => {
		expect(
			isSameJson(ride, {
				...ride,
				distance: 6543.210987654322,
				grades: [0.1 + 1e-16, 4],
			}),
		).toBe(true);
	});

	it.each([
		["a number", { ...ride, distance: 6543.211 }],
		["a text", { ...ride, name: "B" }],
		["the length of a list", { ...ride, grades: [0.1] }],
		["a missing key", { distance: ride.distance, grades: ride.grades }],
		["another key", { ...ride, extra: null }],
		["a null", { ...ride, grades: null }],
		["a list for an object", { ...ride, grades: { 0: 0.1, 1: 4 } }],
	])("notices a change of %s", (_, other) => {
		expect(isSameJson(ride, other)).toBe(false);
		expect(isSameJson(other, ride)).toBe(false);
	});
});
