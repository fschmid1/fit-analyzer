import { useCallback, useEffect, useMemo, useState } from "react";
import {
	Activity,
	AlertCircle,
	CalendarDays,
	CheckCircle2,
	ChevronLeft,
	ChevronRight,
	Clock,
	Loader2,
	RefreshCw,
	Settings2,
	Zap,
} from "lucide-react";
import type {
	CoachCheckin,
	PlanWorkout,
	TrainingPlanResponse,
} from "@fit-analyzer/shared";
import { planTargetLabel, planWeekFor } from "@fit-analyzer/shared";
import { formatDay, formatMinutes } from "../lib/formatters";
import {
	fetchCheckins,
	fetchTrainingPlan,
	refreshTrainingPlan,
} from "../lib/api";
import { useFtp } from "../lib/useFtp";
import { AnimatedButton } from "../components/AnimatedButton";
import { MetricCard } from "../components/MetricCard";
import { TrainingStatePanel } from "../components/TrainingStatePanel";
import {
	PlanWeekCalendar,
	type PlanWeekGroup,
} from "../components/plan/PlanWeekCalendar";
import { Link, useSearchParams } from "react-router-dom";
import { InlineCheckinStrip } from "../components/InlineCheckinStrip";

/** Group workouts into Mon–Sun Plan weeks, oldest week first. */
function groupByWeek(workouts: PlanWorkout[]): PlanWeekGroup[] {
	const weeks = new Map<string, PlanWeekGroup>();
	for (const w of workouts) {
		const week = planWeekFor(w.date);
		const entry = weeks.get(week.key) ?? { ...week, workouts: [] };
		entry.workouts.push(w);
		weeks.set(week.key, entry);
	}
	return [...weeks.values()].sort((a, b) => a.start.localeCompare(b.start));
}

function weekContains(week: PlanWeekGroup, date: string | null): boolean {
	return date != null && date >= week.start && date <= week.end;
}

export function TrainingPlanPage() {
	const [plan, setPlan] = useState<TrainingPlanResponse | null>(null);
	const [loading, setLoading] = useState(true);
	const [refreshing, setRefreshing] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const [notice, setNotice] = useState<string | null>(null);
	const [trainingStateReloadKey, setTrainingStateReloadKey] = useState(0);
	const [selectedWeekKey, setSelectedWeekKey] = useState<string | null>(null);
	const [readinessCheckin, setReadinessCheckin] = useState<CoachCheckin | null>(
		null,
	);
	const [searchParams] = useSearchParams();
	const dateParam = searchParams.get("date");
	const validDateParam =
		dateParam && /^\d{4}-\d{2}-\d{2}$/.test(dateParam) ? dateParam : null;
	const ftp = useFtp();

	const load = useCallback(async (focusDate: string | null) => {
		setLoading(true);
		setError(null);
		try {
			setPlan(await fetchTrainingPlan(focusDate));
		} catch (err) {
			setError(err instanceof Error ? err.message : "Failed to load plan");
		} finally {
			setLoading(false);
		}
	}, []);

	useEffect(() => {
		void load(validDateParam);
	}, [load, validDateParam]);

	useEffect(() => {
		if (!validDateParam) return;
		setSelectedWeekKey(planWeekFor(validDateParam).key);
	}, [validDateParam]);

	useEffect(() => {
		if (!plan?.today) return;
		let cancelled = false;
		fetchCheckins({ date: plan.today, kind: "readiness", limit: 1 })
			.then((data) => {
				if (!cancelled) {
					setReadinessCheckin(
						data.checkins.find((c) => c.status !== "dismissed") ?? null,
					);
				}
			})
			.catch(() => {
				/* inline strip is best-effort */
			});
		return () => {
			cancelled = true;
		};
	}, [plan?.today]);

	const handleRefresh = useCallback(async () => {
		setRefreshing(true);
		setError(null);
		setNotice(null);
		try {
			const result = await refreshTrainingPlan();
			setPlan(result.plan);
			setTrainingStateReloadKey((k) => k + 1);
			setNotice(`Plan refreshed for ${result.weekKey}.`);
		} catch (err) {
			setError(err instanceof Error ? err.message : "Failed to refresh plan");
		} finally {
			setRefreshing(false);
		}
	}, []);

	const weeks = useMemo(() => groupByWeek(plan?.workouts ?? []), [plan]);

	const stats = useMemo(() => {
		const workouts = plan?.workouts ?? [];
		const totalMinutes = workouts.reduce(
			(sum, workout) => sum + workout.durationMinutes,
			0,
		);
		const structured = workouts.filter((w) => w.steps.length > 0).length;
		const activeDays = new Set(workouts.map((w) => w.date)).size;
		return {
			sessions: workouts.length,
			totalMinutes,
			avgMinutes:
				workouts.length > 0 ? Math.round(totalMinutes / workouts.length) : 0,
			structured,
			activeDays,
		};
	}, [plan]);

	const activeWeek = useMemo(() => {
		if (weeks.length === 0) return null;
		return (
			weeks.find((week) => week.key === selectedWeekKey) ??
			weeks.find((week) => weekContains(week, plan?.today ?? null)) ??
			weeks[0]
		);
	}, [weeks, selectedWeekKey, plan?.today]);

	const activeWeekIndex = activeWeek
		? weeks.findIndex((week) => week.key === activeWeek.key)
		: -1;

	const stepWeek = (delta: number) => {
		const next = weeks[activeWeekIndex + delta];
		if (next) setSelectedWeekKey(next.key);
	};

	if (loading) {
		return (
			<div className="flex-1 flex items-center justify-center">
				<div className="flex flex-col items-center gap-4 text-[#9ca1ab]">
					<Loader2 className="w-8 h-8 animate-spin text-[#6aa6ff]" />
					<p className="text-sm">Loading plan…</p>
				</div>
			</div>
		);
	}

	return (
		<div className="flex-1 overflow-y-auto p-4 sm:p-6 lg:p-8 animate-[fadeIn_0.4s_ease-out]">
			<div className="mx-auto flex max-w-[1600px] flex-col gap-6">
				<div className="flex flex-wrap items-start justify-between gap-4">
					<div className="min-w-0">
						<h2 className="text-2xl font-bold text-[#f3f4f6]">Training plan</h2>
						<p className="mt-1 max-w-3xl text-sm text-[#9ca1ab]">
							The coach's planned workouts, read from{" "}
							{plan?.primary
								? planTargetLabel(plan.primary)
								: "your plan target"}
							{plan?.timezone ? ` (${plan.timezone})` : ""}.
							{plan && plan.targets.filter((t) => t.connected).length > 1
								? " Every connected target receives the same plan."
								: ""}
						</p>
					</div>
					<AnimatedButton
						onClick={handleRefresh}
						disabled={refreshing || !plan?.connected}
						className="flex items-center gap-2 rounded-xl border border-[#6aa6ff]/20 bg-[#6aa6ff]/10 px-4 py-2 text-sm font-medium text-[#b6d2ff] transition-colors duration-200 hover:border-[#6aa6ff]/40 hover:bg-[#6aa6ff]/20 cursor-pointer disabled:cursor-not-allowed disabled:opacity-50"
					>
						{refreshing ? (
							<Loader2 className="w-4 h-4 animate-spin" />
						) : (
							<RefreshCw className="w-4 h-4" />
						)}
						{refreshing ? "Refreshing…" : "Refresh now"}
					</AnimatedButton>
				</div>

				{error && (
					<div className="flex items-center gap-3 rounded-xl border border-red-500/20 bg-red-500/10 px-4 py-3 text-sm font-medium text-red-400">
						<AlertCircle className="w-4 h-4 shrink-0" />
						{error}
					</div>
				)}
				{notice && (
					<div className="flex items-center gap-3 rounded-xl border border-emerald-500/20 bg-emerald-500/10 px-4 py-3 text-sm font-medium text-emerald-400">
						<CheckCircle2 className="w-4 h-4 shrink-0" />
						{notice}
					</div>
				)}

				{!plan?.connected ? (
					<div className="flex flex-col items-center justify-center gap-3 rounded-2xl border border-dashed border-[rgba(255,255,255,0.10)] bg-[#1a1b20]/50 px-6 py-16 text-center">
						<CalendarDays className="h-12 w-12 text-[#6aa6ff]/30" />
						<p className="max-w-sm text-sm text-[#9ca1ab]">
							Connect intervals.icu or your Training calendar in Settings and
							the coach's planned workouts will show up here.
						</p>
						<Link
							to="/settings"
							className="flex items-center gap-1.5 text-xs text-[#b6d2ff] hover:text-[#a3c6ff]"
						>
							<Settings2 className="w-3.5 h-3.5" />
							Open settings
						</Link>
					</div>
				) : weeks.length === 0 ? (
					<div className="flex flex-col items-center justify-center gap-3 rounded-2xl border border-dashed border-[rgba(255,255,255,0.10)] bg-[#1a1b20]/50 px-6 py-16 text-center">
						<CalendarDays className="h-12 w-12 text-[#6aa6ff]/30" />
						<p className="max-w-sm text-sm text-[#9ca1ab]">
							No planned workouts yet. Ask the coach in Trainer chat, or hit
							Refresh now to generate the week.
						</p>
					</div>
				) : (
					<>
						<div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
							<MetricCard
								icon={CalendarDays}
								label="Planned sessions"
								value={stats.sessions}
								unit={stats.sessions === 1 ? "session" : "sessions"}
								subValue={`${weeks.length} ${weeks.length === 1 ? "week" : "weeks"} in the forward plan`}
								color="#6aa6ff"
							/>
							<MetricCard
								icon={Clock}
								label="Planned time"
								value={formatMinutes(stats.totalMinutes)}
								unit=""
								subValue={
									stats.sessions > 0
										? `${stats.avgMinutes} min average per session`
										: undefined
								}
								color="#22c55e"
							/>
							<MetricCard
								icon={Zap}
								label="Structured"
								value={`${stats.structured}/${stats.sessions}`}
								unit=""
								subValue={
									stats.sessions > 0
										? `${Math.round((stats.structured / stats.sessions) * 100)}% have step details`
										: undefined
								}
								color="#f59e0b"
							/>
							<MetricCard
								icon={Activity}
								label="Training days"
								value={stats.activeDays}
								unit={stats.activeDays === 1 ? "day" : "days"}
								subValue="Days with at least one planned session"
								color="#38bdf8"
							/>
						</div>

						{weeks.length > 1 && activeWeek && (
							<div className="flex items-center gap-2">
								<button
									type="button"
									onClick={() => stepWeek(-1)}
									disabled={activeWeekIndex <= 0}
									aria-label="Previous week"
									className="flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-lg border border-[rgba(255,255,255,0.08)] bg-[#1c1e23]/70 text-[#9ca1ab] transition-colors hover:border-[rgba(255,255,255,0.14)] hover:text-[#f3f4f6] disabled:cursor-not-allowed disabled:opacity-30"
								>
									<ChevronLeft className="h-4 w-4" />
								</button>
								<div className="flex min-w-0 flex-1 items-center gap-2 overflow-x-auto pb-1">
									{weeks.map((week) => {
										const active = week.key === activeWeek.key;
										const current = weekContains(week, plan.today);
										return (
											<button
												key={week.key}
												type="button"
												onClick={() => setSelectedWeekKey(week.key)}
												className={`flex shrink-0 cursor-pointer items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors duration-200 ${
													active
														? "border-[#6aa6ff]/30 bg-[#6aa6ff]/20 text-[#b6d2ff]"
														: "border-[rgba(255,255,255,0.08)] bg-[#1c1e23]/70 text-[#9ca1ab] hover:border-[rgba(255,255,255,0.14)] hover:text-[#f3f4f6]"
												}`}
											>
												{formatDay(week.start, {
													month: "short",
													day: "numeric",
												})}
												{current && (
													<>
														<span
															className={`h-1.5 w-1.5 rounded-full ${
																active ? "bg-[#b6d2ff]" : "bg-[#6aa6ff]"
															}`}
															aria-hidden="true"
														/>
														<span className="sr-only">This week</span>
													</>
												)}
											</button>
										);
									})}
								</div>
								<button
									type="button"
									onClick={() => stepWeek(1)}
									disabled={
										activeWeekIndex < 0 || activeWeekIndex >= weeks.length - 1
									}
									aria-label="Next week"
									className="flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-lg border border-[rgba(255,255,255,0.08)] bg-[#1c1e23]/70 text-[#9ca1ab] transition-colors hover:border-[rgba(255,255,255,0.14)] hover:text-[#f3f4f6] disabled:cursor-not-allowed disabled:opacity-30"
								>
									<ChevronRight className="h-4 w-4" />
								</button>
							</div>
						)}

						{readinessCheckin && (
							<InlineCheckinStrip checkin={readinessCheckin} />
						)}

						{activeWeek && (
							<PlanWeekCalendar
								week={activeWeek}
								today={plan.today}
								ftp={ftp}
								focusDate={validDateParam}
							/>
						)}
					</>
				)}

				<TrainingStatePanel key={trainingStateReloadKey} />
			</div>
		</div>
	);
}
