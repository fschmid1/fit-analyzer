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
const convert = (...steps: unknown[]) =>
	icuEventToIgpsportWorkout(event({ steps }));
const firstStep = (step: unknown) => convert(step)?.structure[0];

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
		expect(convert({ duration: 60, power })).toBeNull();
	});

	it("uses resolved bpm for heart rate, never the percentage", () => {
		const hr = { value: 85, units: "%lthr" };
		expect(
			firstStep({ duration: 60, hr, _hr: { value: 145 } })?.intensityTarget,
		).toMatchObject({ unit: "HeartRateCustom", minValue: 145, maxValue: 145 });
		expect(convert({ duration: 60, hr })).toBeNull();
	});

	it("rejects the whole workout for one target it cannot express", () => {
		const pace = { value: 90, units: "%pace" };
		const good = { duration: 60, power: { value: 90, units: "%ftp" } };
		expect(convert(good, { duration: 60, pace })).toBeNull();
		expect(
			convert(good, { reps: 3, steps: [good, { duration: 60, pace }] }),
		).toBeNull();
	});

	it("rejects a target without numbers unless it was resolved", () => {
		expect(convert({ duration: 60, power: {} })).toBeNull();
		const power = { units: "power_zone" };
		expect(convert({ duration: 60, power })).toBeNull();
		expect(
			firstStep({ duration: 60, power, _power: { value: 200 } })
				?.intensityTarget,
		).toMatchObject({ unit: "PowerCustom", minValue: 200 });
	});

	it("needs only one of several targets, power first", () => {
		const hr = { value: 145, units: "bpm" };
		const zone = { value: 4, units: "power_zone" };
		expect(
			firstStep({ duration: 60, hr, power: { value: 90, units: "%ftp" } })
				?.intensityTarget?.unit,
		).toBe("PercentOfFTP");
		expect(
			firstStep({ duration: 60, hr, power: zone })?.intensityTarget?.unit,
		).toBe("HeartRateCustom");
	});

	it("keeps free-ride steps, and ignores a cadence without numbers", () => {
		const step = firstStep({ duration: 60, power: null, cadence: {} });
		expect(step?.length).toEqual({ unit: "Second", value: 60 });
		expect(step?.intensityTarget).toBeUndefined();
		expect(step?.cadenceTarget).toBeUndefined();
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
