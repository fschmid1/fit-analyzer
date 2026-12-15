import { useState } from "react";
import {
	Activity,
	Bike,
	ChevronDown,
	Dumbbell,
	Footprints,
	type LucideIcon,
	Repeat,
	Waves,
} from "lucide-react";
import type {
	PlanWorkout,
	PlannedSport,
	WorkoutStep,
	WorkoutStepItem,
	WorkoutStepKind,
} from "@fit-analyzer/shared";
import {
	addDays,
	formatWorkoutTarget,
	isWorkoutRepeat,
	totalWorkoutMinutes,
} from "@fit-analyzer/shared";
import { formatDay, formatMinutes } from "../../lib/formatters";

export interface PlanWeekGroup {
	key: string;
	start: string;
	end: string;
	workouts: PlanWorkout[];
}

const SPORT_META: Record<
	PlannedSport,
	{ label: string; icon: LucideIcon; color: string }
> = {
	Ride: { label: "Ride", icon: Bike, color: "#d5ef95" },
	VirtualRide: { label: "Virtual ride", icon: Bike, color: "#d5ef95" },
	WeightTraining: { label: "Strength", icon: Dumbbell, color: "#f59e0b" },
	Run: { label: "Run", icon: Footprints, color: "#22c55e" },
	Swim: { label: "Swim", icon: Waves, color: "#38bdf8" },
	Rowing: { label: "Row", icon: Waves, color: "#38bdf8" },
	Yoga: { label: "Yoga", icon: Activity, color: "#f472b6" },
	Walk: { label: "Walk", icon: Footprints, color: "#22c55e" },
	Hike: { label: "Hike", icon: Footprints, color: "#22c55e" },
	Crossfit: { label: "CrossFit", icon: Dumbbell, color: "#f59e0b" },
	Workout: { label: "Workout", icon: Dumbbell, color: "#d5ef95" },
};

const STEP_KIND_META: Record<
	WorkoutStepKind,
	{ label: string; color: string }
> = {
	warmup: { label: "Warm-up", color: "#38bdf8" },
	interval: { label: "Interval", color: "#b6e34a" },
	recovery: { label: "Recovery", color: "#22c55e" },
	cooldown: { label: "Cool-down", color: "#60a5fa" },
	free: { label: "Free", color: "#77766c" },
};

interface BarSegment {
	key: string;
	minutes: number;
	color: string;
	label: string;
}

function buildBarSegments(items: WorkoutStepItem[]): BarSegment[] {
	const segments: BarSegment[] = [];
	const pushStep = (step: WorkoutStep, scale: number) => {
		const meta = STEP_KIND_META[step.kind];
		const target = formatWorkoutTarget(step.target);
		segments.push({
			key: `segment-${segments.length}`,
			minutes: step.durationMinutes * scale,
			color: meta.color,
			label: `${step.durationMinutes} min${target ? ` @ ${target}` : ""} (${meta.label})`,
		});
	};
	for (const item of items) {
		if (isWorkoutRepeat(item)) {
			// Long repeats collapse into scaled stripes so the bar stays light.
			const copies = Math.min(item.repeat, 10);
			const scale = item.repeat / copies;
			for (let r = 0; r < copies; r++) {
				for (const step of item.steps) pushStep(step, scale);
			}
		} else {
			pushStep(item, 1);
		}
	}
	return segments;
}

function IntensityBar({ steps }: { steps: WorkoutStepItem[] }) {
	const segments = buildBarSegments(steps);
	if (segments.length === 0) return null;
	return (
		<div
			className="flex h-2 w-full overflow-hidden rounded-full bg-[#121311]"
			aria-hidden="true"
		>
			{segments.map((segment) => (
				<div
					key={segment.key}
					className="h-full min-w-[2px]"
					style={{
						flexGrow: segment.minutes,
						flexBasis: 0,
						backgroundColor: segment.color,
					}}
					title={segment.label}
				/>
			))}
		</div>
	);
}

function StepRow({ step }: { step: WorkoutStep }) {
	const meta = STEP_KIND_META[step.kind];
	const target = formatWorkoutTarget(step.target);
	return (
		<div className="flex items-start gap-2 text-[11px]">
			<span
				className="mt-1 h-2 w-2 shrink-0 rounded-full"
				style={{ backgroundColor: meta.color }}
			/>
			<div className="min-w-0 flex-1">
				<div className="flex flex-wrap items-baseline gap-x-1.5">
					<span className="font-mono font-medium text-[#e9e7dc]">
						{step.durationMinutes} min
					</span>
					{target && <span className="text-[#d9f0a3]">{target}</span>}
					{step.kind !== "interval" && (
						<span className="text-[#8f8e83]">{meta.label}</span>
					)}
				</div>
				{step.note && (
					<p className="mt-0.5 leading-relaxed text-[#a5a499]">{step.note}</p>
				)}
			</div>
		</div>
	);
}

function stepSignature(step: WorkoutStep): string {
	const target = step.target;
	return [
		step.kind,
		step.durationMinutes,
		target?.metric ?? "none",
		target?.pct ?? 0,
		target?.range?.low ?? 0,
		target?.range?.high ?? 0,
		step.note ?? "",
	].join("-");
}

function keyedByContent<T>(
	items: T[],
	signature: (item: T) => string,
): { item: T; key: string }[] {
	const counts = new Map<string, number>();
	return items.map((item) => {
		const base = signature(item);
		const count = counts.get(base) ?? 0;
		counts.set(base, count + 1);
		return { item, key: `${base}-${count}` };
	});
}

function StepList({ items }: { items: WorkoutStepItem[] }) {
	const keyedItems = keyedByContent(items, (item) =>
		isWorkoutRepeat(item)
			? `repeat-${item.repeat}-${item.steps.map(stepSignature).join("|")}`
			: stepSignature(item),
	);
	return (
		<div className="space-y-1.5">
			{keyedItems.map(({ item, key }) => {
				if (isWorkoutRepeat(item)) {
					const keyedSteps = keyedByContent(item.steps, stepSignature);
					return (
						<div
							key={key}
							className="rounded-lg border border-[rgba(255,255,255,0.08)] bg-[#121311]/60 p-2"
						>
							<div className="mb-1.5 flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wide text-[#d9f0a3]">
								<Repeat className="h-3 w-3" />
								{item.repeat} ×
							</div>
							<div className="space-y-1.5">
								{keyedSteps.map(({ item: step, key: stepKey }) => (
									<StepRow key={stepKey} step={step} />
								))}
							</div>
						</div>
					);
				}
				return <StepRow key={key} step={item} />;
			})}
		</div>
	);
}

function WorkoutCard({ workout }: { workout: PlanWorkout }) {
	const [expanded, setExpanded] = useState(false);
	const sport = SPORT_META[workout.sport] ?? SPORT_META.Ride;
	const SportIcon = sport.icon;
	const hasDetails =
		workout.steps.length > 0 || Boolean(workout.description?.trim());
	const structureMinutes =
		workout.steps.length > 0 ? totalWorkoutMinutes(workout.steps) : 0;

	return (
		<article
			className="overflow-hidden rounded-xl border border-[rgba(255,255,255,0.09)] bg-[#1c1d19]/80 transition-colors hover:border-[rgba(255,255,255,0.15)]"
			style={{ borderLeftColor: sport.color, borderLeftWidth: 2 }}
		>
			<button
				type="button"
				onClick={() => hasDetails && setExpanded((value) => !value)}
				aria-expanded={hasDetails ? expanded : undefined}
				className={`w-full p-2.5 text-left ${
					hasDetails ? "cursor-pointer" : "cursor-default"
				}`}
			>
				<div className="flex items-center gap-1.5">
					<span
						className="flex h-5 w-5 shrink-0 items-center justify-center rounded-md"
						style={{ backgroundColor: `${sport.color}20` }}
					>
						<SportIcon className="h-3 w-3" style={{ color: sport.color }} />
					</span>
					<span className="font-mono text-[11px] text-[#d9f0a3]">
						{workout.startTime}
					</span>
					<span className="text-[11px] text-[#a5a499]">
						· {workout.durationMinutes}m
					</span>
					<span className="ml-auto flex shrink-0 items-center gap-1.5">
						{workout.edited && (
							<span className="text-[9px] uppercase tracking-wide text-amber-300/80">
								edited
							</span>
						)}
						{hasDetails && (
							<ChevronDown
								className={`h-3.5 w-3.5 text-[#8f8e83] transition-transform duration-200 ${
									expanded ? "rotate-180" : ""
								}`}
							/>
						)}
					</span>
				</div>
				<p className="mt-1.5 text-sm font-semibold leading-snug text-[#f1f0ea]">
					{workout.focus}
				</p>
				<div className="mt-1 flex flex-wrap items-center gap-x-1.5 text-[11px] text-[#a5a499]">
					<span style={{ color: sport.color }}>{sport.label}</span>
					{structureMinutes > 0 && (
						<span>· {structureMinutes} min structured</span>
					)}
				</div>
				{workout.steps.length > 0 && (
					<div className="mt-2">
						<IntensityBar steps={workout.steps} />
					</div>
				)}
			</button>
			{expanded && (
				<div className="space-y-2 border-t border-[rgba(255,255,255,0.08)] bg-[#121311]/40 p-2.5">
					{workout.description && (
						<p className="whitespace-pre-line text-[11px] leading-relaxed text-[#a5a499]">
							{workout.description}
						</p>
					)}
					{workout.steps.length > 0 && <StepList items={workout.steps} />}
				</div>
			)}
		</article>
	);
}

export function PlanWeekCalendar({
	week,
	today,
}: {
	week: PlanWeekGroup;
	today: string | null;
}) {
	const byDate = new Map<string, PlanWorkout[]>();
	for (const workout of week.workouts) {
		const list = byDate.get(workout.date) ?? [];
		list.push(workout);
		byDate.set(workout.date, list);
	}
	const days = Array.from({ length: 7 }, (_, index) => {
		const date = addDays(week.start, index);
		return { date, workouts: byDate.get(date) ?? [] };
	});
	const weekMinutes = week.workouts.reduce(
		(sum, workout) => sum + workout.durationMinutes,
		0,
	);
	const isCurrentWeek =
		today != null && today >= week.start && today <= week.end;

	return (
		<section className="overflow-hidden rounded-2xl border border-[rgba(255,255,255,0.10)] bg-[#181915]/80">
			<header className="flex flex-wrap items-center justify-between gap-2 border-b border-[rgba(255,255,255,0.09)] bg-[#1c1d19]/50 px-4 py-3 sm:px-5">
				<div className="flex flex-wrap items-center gap-2">
					<h3 className="text-sm font-semibold text-[#f1f0ea]">
						{formatDay(week.start, { month: "short", day: "numeric" })} –{" "}
						{formatDay(week.end, { month: "short", day: "numeric" })}
					</h3>
					{isCurrentWeek && (
						<span className="rounded-full border border-[#c5e86c]/30 bg-[#c5e86c]/15 px-2 py-0.5 text-[10px] font-medium text-[#d9f0a3]">
							This week
						</span>
					)}
				</div>
				<div className="flex flex-wrap items-center gap-3 text-xs text-[#a5a499]">
					<span>
						{week.workouts.length}{" "}
						{week.workouts.length === 1 ? "session" : "sessions"}
					</span>
					<span>{formatMinutes(weekMinutes)}</span>
					<span className="font-mono text-[10px] uppercase tracking-[0.14em] text-[#8f8e83]">
						{week.key}
					</span>
				</div>
			</header>
			<div className="grid grid-cols-1 lg:grid-cols-7">
				{days.map((day) => {
					const hasWorkouts = day.workouts.length > 0;
					const isToday = day.date === today;
					const dayNumber = Number(day.date.slice(8, 10));
					return (
						<div
							key={day.date}
							className={`flex flex-col gap-2 border-b border-[rgba(255,255,255,0.06)] p-2.5 lg:min-h-[10.5rem] lg:border-b-0 lg:border-r lg:last:border-r-0 ${
								isToday ? "bg-[#c5e86c]/[0.07]" : ""
							} ${hasWorkouts ? "" : "hidden lg:flex"}`}
						>
							<header className="flex items-center justify-between gap-1">
								<span
									className={`text-[10px] font-semibold uppercase tracking-wider ${
										isToday ? "text-[#d9f0a3]" : "text-[#8f8e83]"
									}`}
								>
									{formatDay(day.date, { weekday: "short" })}
								</span>
								<span
									className={`text-xs font-semibold ${
										isToday ? "text-[#f1f0ea]" : "text-[#a5a499]"
									}`}
								>
									{dayNumber === 1
										? formatDay(day.date, { month: "short", day: "numeric" })
										: dayNumber}
								</span>
							</header>
							{hasWorkouts ? (
								day.workouts.map((workout) => (
									<WorkoutCard key={workout.id} workout={workout} />
								))
							) : (
								<div className="flex flex-1 items-center justify-center rounded-lg border border-dashed border-[rgba(255,255,255,0.08)] py-3 text-[10px] uppercase tracking-wider text-[#48483f]">
									Rest
								</div>
							)}
						</div>
					);
				})}
			</div>
		</section>
	);
}
