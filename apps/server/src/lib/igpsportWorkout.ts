import type { IntervalsIcuEvent } from "./intervalsIcuClient.js";
import type {
	IgpsportStep,
	IgpsportTarget,
	IgpsportWorkout,
} from "./igpsportClient.js";

/**
 * Pure translation of an intervals.icu planned workout into an iGPSPORT custom
 * workout. Events must be read with `resolve=true`, which adds the watts and
 * bpm (`_power`, `_hr`) behind zone and percentage targets.
 */

interface IcuRange {
	value?: number;
	start?: number;
	end?: number;
	units?: string;
}

interface IcuStep {
	duration?: number;
	distance?: number;
	until_lap_press?: boolean;
	reps?: number;
	steps?: IcuStep[];
	text?: string;
	warmup?: boolean;
	cooldown?: boolean;
	intensity?: string;
	power?: IcuRange;
	_power?: IcuRange;
	hr?: IcuRange;
	_hr?: IcuRange;
	pace?: IcuRange;
	cadence?: IcuRange;
}

interface IcuDoc {
	duration?: number;
	steps?: IcuStep[];
}

const DEFAULT_NAMES: Record<IgpsportStep["intensityClass"], string> = {
	WarmUp: "Warm up",
	Active: "Work",
	Rest: "Recovery",
	CoolDown: "Cool down",
};

const MAX_TITLE = 64;
const MAX_DESCRIPTION = 500;

function positive(value: unknown): value is number {
	return typeof value === "number" && Number.isFinite(value) && value > 0;
}

/** The low and high end of a target; a ramp down is still a low-high band. */
function bounds(
	range: IcuRange | undefined,
): { minValue: number; maxValue: number } | null {
	const start = range?.start ?? range?.value;
	const end = range?.end ?? range?.value;
	const low = start ?? end;
	const high = end ?? start;
	if (low == null || high == null) return null;
	return {
		minValue: Math.round(Math.min(low, high)),
		maxValue: Math.round(Math.max(low, high)),
	};
}

function powerTarget(step: IcuStep): IgpsportTarget | null {
	const units = step.power?.units?.toLowerCase();
	if (units === "%ftp") {
		const percent = bounds(step.power);
		if (percent) return { unit: "PercentOfFTP", ...percent };
	}
	// A raw value is only watts when it says so: a zone number is not 4 W.
	const watts =
		bounds(step._power) ?? (units === "w" ? bounds(step.power) : null);
	return watts && { unit: "PowerCustom", value: 0, ...watts };
}

function heartRateTarget(step: IcuStep): IgpsportTarget | null {
	const bpm =
		bounds(step._hr) ??
		(step.hr?.units?.toLowerCase() === "bpm" ? bounds(step.hr) : null);
	return bpm && { unit: "HeartRateCustom", value: 0, ...bpm };
}

/**
 * Whether the step asks for an intensity. A target object without numbers
 * counts: something was planned that we cannot read, and reporting the ride is
 * better than sending the step as a free ride.
 */
function hasIntensityTarget(step: IcuStep): boolean {
	return step.power != null || step.hr != null || step.pace != null;
}

function intensityClass(step: IcuStep): IgpsportStep["intensityClass"] {
	const intensity = step.intensity?.toLowerCase();
	// This app writes the step kind as the start of the step text.
	const text = step.text?.trim().toLowerCase() ?? "";
	if (step.warmup || intensity === "warmup" || /^warm[\s-]?up\b/.test(text)) {
		return "WarmUp";
	}
	if (
		step.cooldown ||
		intensity === "cooldown" ||
		/^cool[\s-]?down\b/.test(text)
	) {
		return "CoolDown";
	}
	if (
		intensity === "rest" ||
		intensity === "recovery" ||
		/^(rest|recovery)\b/.test(text)
	) {
		return "Rest";
	}
	return "Active";
}

function stepLength(step: IcuStep): IgpsportStep["length"] | null {
	// intervals.icu also estimates a duration for a distance step.
	if (positive(step.distance)) {
		return { unit: "Meter", value: Math.round(step.distance) };
	}
	if (positive(step.duration)) {
		return { unit: "Second", value: Math.round(step.duration) };
	}
	return null;
}

/** Null when any step has no iGPSPORT equivalent: never send part of a workout. */
function convertSteps(steps: IcuStep[]): IgpsportStep[] | null {
	const converted: IgpsportStep[] = [];
	for (const step of steps) {
		const next = convertStep(step);
		if (!next) return null;
		converted.push(next);
	}
	return converted.length > 0 ? converted : null;
}

function convertStep(step: IcuStep): IgpsportStep | null {
	const text = step.text?.trim().slice(0, MAX_TITLE);
	if (Array.isArray(step.steps) && step.steps.length > 0) {
		const nested = convertSteps(step.steps);
		return (
			nested && {
				type: "Repetition",
				name: text || "Repeat",
				intensityClass: "Active",
				openDuration: "false",
				length: {
					unit: "Repetition",
					value: positive(step.reps) ? Math.round(step.reps) : 1,
				},
				steps: nested,
			}
		);
	}

	const open = step.until_lap_press === true;
	const length = open ? null : stepLength(step);
	if (!open && !length) return null;

	const kind = intensityClass(step);
	const intensityTarget = powerTarget(step) ?? heartRateTarget(step);
	if (!intensityTarget && hasIntensityTarget(step)) return null;
	// Cadence is secondary guidance, and only fails to convert without a number,
	// so it never holds a ride back.
	const cadence = bounds(step.cadence);
	return {
		type: "Step",
		name: text || DEFAULT_NAMES[kind],
		intensityClass: kind,
		openDuration: open ? "true" : "false",
		...(length ? { length } : {}),
		...(intensityTarget ? { intensityTarget } : {}),
		...(cadence ? { cadenceTarget: { unit: "Cadence", ...cadence } } : {}),
	};
}

function sumSeconds(steps: IgpsportStep[]): number {
	return steps.reduce((total, step) => {
		if (step.steps) {
			return total + (step.length?.value ?? 1) * sumSeconds(step.steps);
		}
		return total + (step.length?.unit === "Second" ? step.length.value : 0);
	}, 0);
}

/** "30 Dec Threshold": the iGPSPORT library has no dates of its own. */
function datedTitle(date: string, name: string): string {
	const day = new Date(`${date}T00:00:00Z`).toLocaleDateString("en-GB", {
		day: "2-digit",
		month: "short",
		timeZone: "UTC",
	});
	return `${day} ${name}`.slice(0, MAX_TITLE);
}

/**
 * The iGPSPORT workout for an event, or null when it cannot be executed on the
 * device: no structured steps, or a step without a usable length or with an
 * intensity target iGPSPORT cannot express.
 */
export function icuEventToIgpsportWorkout(
	event: IntervalsIcuEvent,
): IgpsportWorkout | null {
	const date = event.start_date_local?.slice(0, 10);
	const doc = event.workout_doc as IcuDoc | null | undefined;
	if (!date || !Array.isArray(doc?.steps)) return null;
	const structure = convertSteps(doc.steps);
	if (!structure) return null;

	const totalTime = [doc.duration, event.moving_time].find(positive);
	return {
		title: datedTitle(date, event.name?.trim() || "Workout"),
		description: (event.description ?? "").trim().slice(0, MAX_DESCRIPTION),
		totalTime: Math.round(totalTime ?? sumSeconds(structure)),
		workoutType: "bike",
		sportBigType: 1,
		allowDeletion: true,
		structure,
	};
}
