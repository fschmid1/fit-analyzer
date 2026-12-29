/**
 * Writes FitCore's plan fixture from the functions the web app uses, so that
 * the Swift port is tested against them. Run it after changing one of them:
 *
 *   bun apps/ios/scripts/plan-fixture.ts
 */
import { buildCheckinPrefillPrompt } from "../../web/src/lib/checkinPrefill";
import { formatMinutes } from "../../web/src/lib/formatters";
import {
	addDays,
	type CoachCheckin,
	formatWorkoutTarget,
	formatWorkoutTargetWatts,
	isoWeekKey,
	mondayIndex,
	planWeekFor,
	totalWorkoutMinutes,
	type WorkoutStep,
	type WorkoutStepItem,
	type WorkoutTarget,
} from "../../../packages/shared/src/index";

const days = [
	"2026-09-28",
	"2026-10-04",
	"2026-12-31",
	"2027-01-01",
	"2027-01-03",
	"2027-01-04",
	"2024-02-29",
	"2025-12-29",
	"2021-01-03",
	"2020-12-28",
	"2026-03-29",
	"1969-12-31",
];

function target(
	metric: WorkoutTarget["metric"],
	pct: number,
	range: WorkoutTarget["range"] = null,
): WorkoutTarget {
	return { metric, pct, range };
}

function step(
	kind: WorkoutStep["kind"],
	durationMinutes: number,
	stepTarget: WorkoutTarget | null = null,
): WorkoutStep {
	return { kind, durationMinutes, target: stepTarget, note: null };
}

const targets = [
	target("power", 60),
	target("power", 68, { low: 65, high: 72 }),
	target("power", 105, { low: 95, high: 105 }),
	target("power", 50.5),
	target("hr", 80),
	target("pace", 97.5, { low: 95, high: 100 }),
];

const workouts: WorkoutStepItem[][] = [
	[
		step("warmup", 10, target("power", 55)),
		{
			repeat: 4,
			steps: [
				step("interval", 8, target("power", 105)),
				step("recovery", 4, target("power", 55)),
			],
		},
		step("cooldown", 5),
	],
	[{ repeat: 20, steps: [step("interval", 0.5), step("recovery", 0.75)] }],
	[step("free", 45.5)],
	[],
];

const bodies = [
	"Short.",
	"**Ready.** HRV is up.\n\n- Slept 7.5\u00a0h\n-  Form +4 \n",
	"x".repeat(240),
	"x".repeat(241),
	"word ".repeat(70),
	`${"a".repeat(236)}  \n b c d e f`,
	"🚴é".repeat(90),
];

function checkin(body: string): CoachCheckin {
	return {
		id: "checkin-1",
		kind: "ride_debrief",
		title: "Ride debrief · Threshold 4×8",
		body,
		toolCalls: [],
		subject: { type: "ride", rideKey: "strava:123" },
		status: "unread",
		pushStatus: "none",
		pushedAt: null,
		pushError: null,
		createdAt: "2026-12-16T08:00:00.000Z",
		localDate: "2026-12-16",
		activityId: null,
		action: null,
	};
}

const ftps = [250, 263, 0, null];
const minutes = [0, 0.4, 45, 59.5, 60, 75, 119.5, -5, 600.2];

const fixture = {
	days: days.map((day) => ({
		day,
		plus45: addDays(day, 45),
		minus3: addDays(day, -3),
		index: mondayIndex(day),
		isoWeek: isoWeekKey(day),
		week: planWeekFor(day),
	})),
	ftps,
	targets: targets.map((t) => ({
		target: t,
		label: formatWorkoutTarget(t),
		watts: ftps.map((ftp) => formatWorkoutTargetWatts(t, ftp)),
	})),
	workouts: workouts.map((steps) => ({
		steps,
		minutes: totalWorkoutMinutes(steps),
	})),
	minutes: minutes.map((value) => ({ value, text: formatMinutes(value) })),
	drafts: bodies.map((body) => ({
		checkin: checkin(body),
		text: buildCheckinPrefillPrompt(checkin(body)),
	})),
};

await Bun.write(
	`${import.meta.dir}/../Packages/FitCore/Tests/FitCoreTests/Fixtures/plan.json`,
	`${JSON.stringify(fixture, null, "\t")}\n`,
);
