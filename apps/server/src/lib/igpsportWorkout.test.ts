import { describe, expect, it } from "bun:test";
import { icuEventToIgpsportWorkout } from "./igpsportWorkout.js";
import { buildIcuWorkoutDoc } from "./intervalsIcuPlanSync.js";

const event = (workout_doc: unknown) => ({
	id: 1,
	name: "Threshold",
	category: "WORKOUT",
	type: "Ride",
	start_date_local: "2026-12-30T17:00:00",
	workout_doc,
});
const firstStep = (step: unknown) =>
	icuEventToIgpsportWorkout(event({ steps: [step] }))?.structure[0];

describe("icuEventToIgpsportWorkout", () => {
	it("translates the workouts this app writes, repeats included", () => {
		const target = (pct: number) => ({
			metric: "power" as const,
			pct,
			range: null,
		});
		const doc = buildIcuWorkoutDoc([
			{ kind: "warmup", durationMinutes: 10, target: target(55), note: null },
			{
				repeat: 3,
				steps: [
					{
						kind: "interval",
						durationMinutes: 8,
						target: { ...target(98), range: { low: 95, high: 101 } },
						note: null,
					},
					{
						kind: "recovery",
						durationMinutes: 4,
						target: target(50),
						note: "easy",
					},
				],
			},
		]);
		const workout = icuEventToIgpsportWorkout(event(doc));
		expect(workout).toMatchObject({
			title: "30 Dec Threshold",
			totalTime: 600 + 3 * 720,
			structure: [
				{
					type: "Step",
					intensityClass: "WarmUp",
					openDuration: "false",
					length: { unit: "Second", value: 600 },
					intensityTarget: { unit: "PercentOfFTP", minValue: 55, maxValue: 55 },
				},
				{
					type: "Repetition",
					length: { unit: "Repetition", value: 3 },
					steps: [
						{
							intensityClass: "Active",
							intensityTarget: { minValue: 95, maxValue: 101 },
						},
						{ intensityClass: "Rest", name: "recovery — easy" },
					],
				},
			],
		});
	});

	it("uses resolved watts for zones, never the zone number", () => {
		const power = { value: 4, units: "power_zone" };
		expect(
			firstStep({ duration: 60, power, _power: { start: 240, end: 270 } })
				?.intensityTarget,
		).toEqual({ unit: "PowerCustom", value: 0, minValue: 240, maxValue: 270 });
		expect(firstStep({ duration: 60, power })?.intensityTarget).toBeUndefined();
	});

	it("uses resolved bpm for heart rate, never the percentage", () => {
		const hr = { value: 85, units: "%lthr" };
		expect(
			firstStep({ duration: 60, hr, _hr: { value: 145 } })?.intensityTarget,
		).toMatchObject({ unit: "HeartRateCustom", minValue: 145, maxValue: 145 });
		expect(firstStep({ duration: 60, hr })?.intensityTarget).toBeUndefined();
	});

	it("orders a ramp down, and keeps cadence", () => {
		expect(
			firstStep({
				duration: 300,
				power: { start: 70, end: 40, units: "%ftp" },
				cadence: { value: 90, units: "rpm" },
			}),
		).toMatchObject({
			intensityTarget: { minValue: 40, maxValue: 70 },
			cadenceTarget: { unit: "Cadence", minValue: 90, maxValue: 90 },
		});
	});

	it("supports distance and lap-button steps", () => {
		expect(firstStep({ distance: 5000, duration: 600 })?.length).toEqual({
			unit: "Meter",
			value: 5000,
		});
		const open = firstStep({ until_lap_press: true, duration: 60 });
		expect(open?.openDuration).toBe("true");
		expect(open?.length).toBeUndefined();
	});

	it("rejects workouts it could only send in part", () => {
		expect(icuEventToIgpsportWorkout(event(null))).toBeNull();
		expect(icuEventToIgpsportWorkout(event({ steps: [] }))).toBeNull();
		expect(
			icuEventToIgpsportWorkout(event({ steps: [{ duration: 60 }, {}] })),
		).toBeNull();
	});
});
