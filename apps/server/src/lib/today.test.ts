import "./testAppDb.js";
import { describe, expect, it, spyOn } from "bun:test";
import type {
	HealthData,
	PlanWorkout,
	TrainingPlanResponse,
	WorkoutStepItem,
} from "@fit-analyzer/shared";

const { mainEffort, readToday } = await import("./today.js");
type TodayDeps = Parameters<typeof readToday>[1];

const NOW = new Date("2026-12-28T23:30:00Z");

const step = (
	durationMinutes: number,
	pct: number,
	kind: "interval" | "recovery" | "warmup" = "interval",
) => ({
	kind,
	durationMinutes,
	target: { metric: "power" as const, pct, range: null },
	note: null,
});

function workout(date: string, focus: string, startTime = "17:00") {
	return {
		id: focus,
		date,
		startTime,
		durationMinutes: 90,
		focus,
		description: null,
		edited: false,
		sport: "Ride",
		steps: [step(8, 100)],
		target: "intervalsIcu",
	} satisfies PlanWorkout;
}

function plan(workouts: PlanWorkout[], connected = true): TrainingPlanResponse {
	return {
		connected,
		timezone: "Europe/Berlin",
		workouts,
		today: "2026-12-29",
		primary: connected ? "intervalsIcu" : null,
		targets: [],
	};
}

const health: HealthData = {
	rhr: { current: 48, trend7d: 47, status: "normal" },
	hrv: null,
	respiratoryRate: null,
	spo2: null,
	temperature: null,
	morningHeartRate: null,
	sleep: null,
	bodyComposition: null,
};

function deps(overrides: Partial<TodayDeps> = {}): TodayDeps {
	return {
		timezone: () => "Europe/Berlin",
		date: () => "2026-12-29",
		readPlan: async () => plan([]),
		resolveHealth: async () => null,
		trainingLoad: () => ({
			ftp: { watts: 250, source: "profile" },
			crossTrainingSessions: 0,
			current: { ctl: 50, atl: 40, tsb: 10, form: "rested/ready" },
		}),
		unreadCheckins: () => 2,
		deadlineMs: 20,
		...overrides,
	};
}

describe("readToday", () => {
	it("splits the plan into today and tomorrow, started workouts included", async () => {
		let asked: unknown;
		const today = await readToday(
			"alex",
			deps({
				readPlan: async (_user, options) => {
					asked = options;
					return plan([
						workout("2026-12-28", "Yesterday"),
						workout("2026-12-29", "Early", "06:00"),
						workout("2026-12-29", "Late"),
						workout("2026-12-30", "Next"),
					]);
				},
			}),
			NOW,
		);
		expect(asked).toEqual({
			includeStarted: true,
			window: { oldest: "2026-12-29", newest: "2026-12-30" },
		});
		expect(today.plan.status).toBe("ready");
		expect(today.plan.workouts.map((w) => w.title)).toEqual(["Early", "Late"]);
		expect(today.plan.tomorrow.map((w) => w.title)).toEqual(["Next"]);
		expect(today.plan.workouts[0].target).toBe("8 min @ 250 W");
	});

	it("tells an empty plan from one that is not connected", async () => {
		const none = await readToday("alex", deps(), NOW);
		expect(none.plan).toEqual({ status: "ready", workouts: [], tomorrow: [] });
		const off = await readToday(
			"alex",
			deps({ readPlan: async () => plan([], false) }),
			NOW,
		);
		expect(off.plan.status).toBe("not_connected");
	});

	it("answers without a plan that fails or hangs", async () => {
		const warn = spyOn(console, "warn").mockImplementation(() => {});
		for (const readPlan of [
			() => Promise.reject(new Error("502")),
			() => new Promise<never>(() => {}),
		]) {
			const today = await readToday("alex", deps({ readPlan }), NOW);
			expect(today.plan.status).toBe("unavailable");
			expect(today.load?.tsb).toBe(10);
			expect(today.unreadCheckins).toBe(2);
		}
		warn.mockRestore();
	});

	it("leaves out what there is no data for", async () => {
		const today = await readToday(
			"alex",
			deps({
				trainingLoad: () => ({
					ftp: null,
					crossTrainingSessions: 0,
					current: { ctl: 0, atl: 0, tsb: 0, form: "balanced" },
				}),
				resolveHealth: async () => ({
					data: { ...health, rhr: null },
					newestDate: null,
				}),
			}),
			NOW,
		);
		expect(today.load).toBeNull();
		expect(today.readiness).toBeNull();
	});

	it("passes health on as it is, with its day", async () => {
		const today = await readToday(
			"alex",
			deps({
				resolveHealth: async () => ({ data: health, newestDate: "2026-12-27" }),
			}),
			NOW,
		);
		expect(today.readiness).toEqual({
			asOf: "2026-12-27",
			rhr: health.rhr,
			hrv: null,
			sleep: null,
		});
	});
});

describe("mainEffort", () => {
	const intervals: WorkoutStepItem[] = [
		step(15, 55, "warmup"),
		{ repeat: 4, steps: [step(8, 100), step(4, 50, "recovery")] },
		step(20, 65),
	];

	it("prefers a set to a longer easy step, and work to recovery", () => {
		const asReadBack: WorkoutStepItem[] = [
			step(60, 65),
			{ repeat: 6, steps: [step(1, 130), step(3, 50)] },
		];
		expect(mainEffort(asReadBack, 200)).toBe("6 × 1 min @ 260 W");
		expect(mainEffort([step(30, 55), step(20, 90)], 200)).toBe(
			"20 min @ 180 W",
		);
	});

	it("names the repeated set", () => {
		expect(mainEffort(intervals, 250)).toBe("4 × 8 min @ 250 W");
		expect(mainEffort(intervals, null)).toBe("4 × 8 min @ 100% FTP");
	});

	it("is silent without a target", () => {
		expect(mainEffort([], 250)).toBeNull();
		expect(mainEffort([{ ...step(60, 60), target: null }], 250)).toBeNull();
	});
});
