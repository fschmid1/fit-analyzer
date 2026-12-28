import { addDays, type HeatmapResponse } from "@fit-analyzer/shared";
import {
	Activity,
	AlertCircle,
	BarChart3,
	Bike,
	ChevronDown,
	Clock,
	Droplets,
	Flame,
	Gauge,
	Heart,
	Loader2,
	Moon,
	Route,
	Smartphone,
	Thermometer,
	TrendingUp,
	Watch,
	Wind,
	Zap,
} from "lucide-react";
import {
	lazy,
	type ReactNode,
	Suspense,
	useCallback,
	useEffect,
	useRef,
	useState,
} from "react";
import { AnimatedButton } from "../components/AnimatedButton";
import { ErrorBoundary } from "../components/ErrorBoundary";
import { HealthMonitorCard } from "../components/HealthMonitorCard";
import { PageLoader } from "../components/PageLoader";
import { MetricCard } from "../components/MetricCard";
import { ZonesCard } from "../components/ZonesCard";
import { fetchHeatmap, fetchStats, type StatsResponse } from "../lib/api";
import { localIsoDate, utcToLocaleString } from "../lib/formatters";

const HealthHistoryCharts = lazy(() =>
	import("../components/HealthHistoryCharts").then((m) => ({
		default: m.HealthHistoryCharts,
	})),
);
const HeatmapMap = lazy(() =>
	import("../components/HeatmapMap").then((m) => ({ default: m.HeatmapMap })),
);

type Preset = "7d" | "30d" | "90d" | "year" | "custom";

function dateFromDaysBack(daysBack: number): string {
	return addDays(localIsoDate(), -daysBack);
}

function startOfYear(): string {
	return `${new Date().getFullYear()}-01-01`;
}

function formatShortDate(dateStr: string): string {
	const [y, m, d] = dateStr.split("-").map(Number);
	if (!y || !m || !d) return dateStr;
	return new Date(y, m - 1, d).toLocaleDateString("en-US", {
		month: "short",
		day: "numeric",
	});
}

function rangeLabel(startDate: string, endDate: string): string {
	if (!startDate || !endDate) return "";
	const endYear = endDate.slice(0, 4);
	const start =
		startDate.slice(0, 4) === endYear
			? formatShortDate(startDate)
			: `${formatShortDate(startDate)}, ${startDate.slice(0, 4)}`;
	return `${start} – ${formatShortDate(endDate)}, ${endYear}`;
}

function presetRange(preset: Preset): { startDate: string; endDate: string } {
	switch (preset) {
		case "7d":
			return { startDate: dateFromDaysBack(7), endDate: localIsoDate() };
		case "30d":
			return { startDate: dateFromDaysBack(30), endDate: localIsoDate() };
		case "90d":
			return { startDate: dateFromDaysBack(90), endDate: localIsoDate() };
		case "year":
			return { startDate: startOfYear(), endDate: localIsoDate() };
		case "custom":
			return { startDate: "", endDate: "" };
	}
}

function Section({
	label,
	meta,
	children,
}: {
	label: string;
	meta?: ReactNode;
	children: ReactNode;
}) {
	return (
		<section className="flex flex-col gap-3">
			<div className="flex min-h-6 flex-wrap items-center justify-between gap-2">
				<h3 className="text-xs font-semibold uppercase tracking-wider text-[#9ca1ab]">
					{label}
				</h3>
				{meta ? (
					<div className="flex flex-wrap items-center gap-2">{meta}</div>
				) : null}
			</div>
			{children}
		</section>
	);
}

function MetricGroup({
	label,
	children,
}: {
	label?: string;
	children: ReactNode;
}) {
	return (
		<div className="flex flex-col gap-2">
			{label ? (
				<h4 className="text-[10px] font-semibold uppercase tracking-wider text-[#6f747e]">
					{label}
				</h4>
			) : null}
			<div className="grid grid-cols-[repeat(auto-fit,minmax(220px,1fr))] gap-3">
				{children}
			</div>
		</div>
	);
}

export function StatsPage() {
	const [preset, setPreset] = useState<Preset>("30d");
	const [startDate, setStartDate] = useState(() => dateFromDaysBack(30));
	const [endDate, setEndDate] = useState(() => localIsoDate());
	const [data, setData] = useState<StatsResponse | null>(null);
	const [heatmapData, setHeatmapData] = useState<HeatmapResponse | null>(null);
	const [heatmapLoading, setHeatmapLoading] = useState(true);
	const [heatmapError, setHeatmapError] = useState<string | null>(null);
	const [loading, setLoading] = useState(true);
	const [error, setError] = useState<string | null>(null);
	const [showMap, setShowMap] = useState(true);

	// Ignore responses from superseded requests when the range changes quickly.
	const statsRequest = useRef(0);
	const heatmapRequest = useRef(0);

	const load = useCallback(async (sd: string, ed: string) => {
		const statsId = ++statsRequest.current;
		const heatmapId = ++heatmapRequest.current;

		setLoading(true);
		setError(null);
		setHeatmapLoading(true);
		setHeatmapError(null);

		const [statsResult, heatmapResult] = await Promise.allSettled([
			fetchStats(sd, ed),
			fetchHeatmap(sd, ed),
		]);

		if (statsRequest.current !== statsId) return;
		if (statsResult.status === "fulfilled") {
			setData(statsResult.value);
		} else {
			setError(
				statsResult.reason instanceof Error
					? statsResult.reason.message
					: "Failed to load stats",
			);
		}
		setLoading(false);

		if (heatmapRequest.current !== heatmapId) return;
		if (heatmapResult.status === "fulfilled") {
			setHeatmapData(heatmapResult.value);
		} else {
			setHeatmapError("Failed to load heatmap data");
		}
		setHeatmapLoading(false);
	}, []);

	useEffect(() => {
		if (preset === "custom") return;
		const range = presetRange(preset);
		setStartDate(range.startDate);
		setEndDate(range.endDate);
		load(range.startDate, range.endDate);
	}, [preset, load]);

	const handleCustomApply = () => {
		if (startDate && endDate) {
			load(startDate, endDate);
		}
	};

	const presets: { key: Preset; label: string }[] = [
		{ key: "7d", label: "7 days" },
		{ key: "30d", label: "30 days" },
		{ key: "90d", label: "90 days" },
		{ key: "year", label: "This year" },
		{ key: "custom", label: "Custom" },
	];

	const activityStats = data?.activityStats;
	const hasActivities = (activityStats?.count ?? 0) > 0;
	const hasHealth = data?.health != null;
	const healthHistory = data?.history ?? [];
	const hasHistory = healthHistory.length > 0;

	const heatmapPoints = heatmapData?.points ?? [];
	const hasHeatmap = heatmapPoints.length > 0;
	const initialLoading = loading && !data;
	const showHeatmapSection =
		!initialLoading && (heatmapLoading || heatmapError || hasHeatmap);

	return (
		<div className="flex-1 overflow-y-auto p-4 sm:p-6 lg:p-8 animate-[fadeIn_0.4s_ease-out]">
			<div className="mx-auto flex max-w-[1600px] flex-col gap-6">
				<header className="flex flex-col gap-4">
					<div className="flex flex-wrap items-start justify-between gap-4">
						<div className="min-w-0">
							<h2 className="text-2xl font-bold text-[#f3f4f6]">Stats</h2>
							<p className="mt-1 max-w-2xl text-sm text-[#9ca1ab]">
								Training volume, power and recovery for the selected period.
							</p>
						</div>
					</div>

					{/* Date range — always visible, independent of the data below. */}
					<div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[rgba(255,255,255,0.08)] bg-[#1c1e23]/70 p-2">
						<div className="flex flex-wrap gap-1">
							{presets.map((p) => (
								<AnimatedButton
									key={p.key}
									onClick={() => setPreset(p.key)}
									className={`rounded-lg px-3 py-1.5 text-sm font-medium transition-colors duration-200 cursor-pointer ${
										preset === p.key
											? "bg-[#6aa6ff]/20 text-[#b6d2ff]"
											: "text-[#9ca1ab] hover:bg-[#272a31] hover:text-[#f3f4f6]"
									}`}
								>
									{p.label}
								</AnimatedButton>
							))}
						</div>

						{preset === "custom" ? (
							<div className="flex flex-wrap items-end gap-2 px-1">
								<label className="flex flex-col gap-1">
									<span className="text-[10px] font-medium uppercase tracking-wider text-[#9ca1ab]">
										From
									</span>
									<input
										type="date"
										value={startDate}
										onChange={(e) => setStartDate(e.target.value)}
										className="rounded-lg border border-[rgba(255,255,255,0.10)] bg-[#101114] px-2.5 py-1.5 text-xs text-[#f3f4f6] focus:border-[#6aa6ff]/50 focus:outline-none"
									/>
								</label>
								<label className="flex flex-col gap-1">
									<span className="text-[10px] font-medium uppercase tracking-wider text-[#9ca1ab]">
										To
									</span>
									<input
										type="date"
										value={endDate}
										onChange={(e) => setEndDate(e.target.value)}
										className="rounded-lg border border-[rgba(255,255,255,0.10)] bg-[#101114] px-2.5 py-1.5 text-xs text-[#f3f4f6] focus:border-[#6aa6ff]/50 focus:outline-none"
									/>
								</label>
								<AnimatedButton
									onClick={handleCustomApply}
									disabled={!startDate || !endDate}
									className="rounded-lg border border-[#6aa6ff]/30 bg-[#6aa6ff]/20 px-3 py-1.5 text-xs font-medium text-[#b6d2ff] transition-colors duration-200 hover:bg-[#6aa6ff]/30 cursor-pointer disabled:cursor-not-allowed disabled:opacity-40"
								>
									Apply
								</AnimatedButton>
							</div>
						) : (
							<div className="flex items-center gap-2 px-2 text-xs text-[#6f747e]">
								{loading && data ? (
									<>
										<Loader2 className="h-3.5 w-3.5 animate-spin text-[#6aa6ff]" />
										Updating…
									</>
								) : (
									rangeLabel(startDate, endDate)
								)}
							</div>
						)}
					</div>
				</header>

				{error && (
					<div className="flex items-center gap-3 rounded-2xl border border-[#ef4444]/20 bg-[#ef4444]/10 px-4 py-3 text-[#fca5a5]">
						<AlertCircle className="h-4 w-4 shrink-0" />
						<p className="flex-1 text-sm font-medium">{error}</p>
						<AnimatedButton
							onClick={() => load(startDate, endDate)}
							className="cursor-pointer text-xs font-medium text-[#9ca1ab] hover:text-[#f3f4f6]"
						>
							Retry
						</AnimatedButton>
					</div>
				)}

				{loading && !data && (
					<div className="flex items-center gap-3 py-16 text-[#9ca1ab]">
						<Loader2 className="h-5 w-5 animate-spin" />
						<span className="text-sm">Loading stats…</span>
					</div>
				)}

				{!loading &&
					!error &&
					data &&
					!hasActivities &&
					!hasHealth &&
					!hasHistory && (
						<div className="flex flex-col items-center gap-3 rounded-2xl border border-dashed border-[rgba(255,255,255,0.10)] bg-[#1a1b20]/50 py-16 text-[#9ca1ab]">
							<BarChart3 className="h-12 w-12 opacity-30" />
							<p className="text-sm">No data for this period.</p>
						</div>
					)}

				{data && (hasHealth || hasHistory) && (
					<Section
						label="Health"
						meta={
							data.sourceUsed && (
								<div className="flex items-center gap-1.5 rounded-md border border-[rgba(255,255,255,0.10)] bg-[#101114] px-2 py-1 text-[#9ca1ab]">
									{data.sourceUsed === "health_auto_export" ? (
										<>
											<Smartphone className="h-3 w-3 text-emerald-400" />
											<span className="text-[10px] font-medium text-emerald-400">
												HAE
											</span>
										</>
									) : (
										<>
											<Watch className="h-3 w-3 text-[#6aa6ff]" />
											<span className="text-[10px] font-medium text-[#6aa6ff]">
												OW
											</span>
										</>
									)}
									{data.lastSyncAt && (
										<span className="text-[10px] text-[#6f747e]">
											· {utcToLocaleString(data.lastSyncAt)}
										</span>
									)}
								</div>
							)
						}
					>
						<div className="flex flex-col gap-4">
							{data.health && (
								<div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
									<HealthMonitorCard
										icon={Heart}
										label="RHR"
										value={data.health.rhr?.current ?? "—"}
										unit={data.health.rhr?.current != null ? "bpm" : ""}
										status={data.health.rhr?.status ?? "normal"}
									/>
									<HealthMonitorCard
										icon={Activity}
										label="HRV"
										value={data.health.hrv?.current ?? "—"}
										unit={data.health.hrv?.current != null ? "ms" : ""}
										status={data.health.hrv?.status ?? "normal"}
									/>
									<HealthMonitorCard
										icon={Wind}
										label="RR"
										value={data.health.respiratoryRate?.current ?? "—"}
										unit={
											data.health.respiratoryRate?.current != null ? "rpm" : ""
										}
										status={data.health.respiratoryRate?.status ?? "normal"}
										gaugeType="respiratoryRate"
										gaugeValue={data.health.respiratoryRate?.current ?? null}
									/>
									<HealthMonitorCard
										icon={Droplets}
										label="SpO2"
										value={data.health.spo2?.current ?? "—"}
										unit={data.health.spo2?.current != null ? "%" : ""}
										status={data.health.spo2?.status ?? "normal"}
										gaugeType="spo2"
										gaugeValue={data.health.spo2?.current ?? null}
									/>
									<HealthMonitorCard
										icon={Thermometer}
										label="Temp"
										value={data.health.temperature?.current ?? "—"}
										unit={data.health.temperature?.current != null ? "°C" : ""}
										status={data.health.temperature?.status ?? "normal"}
										gaugeType="temperature"
										gaugeValue={data.health.temperature?.current ?? null}
									/>
									<HealthMonitorCard
										icon={Moon}
										label="Sleep"
										value={
											data.health.sleep?.recentNights[0]?.durationFormatted ??
											"—"
										}
										unit=""
										status="normal"
									/>
								</div>
							)}

							{hasHistory && (
								<div className="flex flex-col gap-2">
									<h4 className="text-[10px] font-semibold uppercase tracking-wider text-[#6f747e]">
										{hasHealth ? "Trends" : "Recent history"}
									</h4>
									<ErrorBoundary>
										<Suspense fallback={<PageLoader className="h-48" />}>
											<HealthHistoryCharts history={healthHistory} />
										</Suspense>
									</ErrorBoundary>
								</div>
							)}
						</div>
					</Section>
				)}

				{activityStats && hasActivities && (
					<Section
						label="Activities"
						meta={
							<span className="text-xs text-[#6f747e]">
								{activityStats.count} ride
								{activityStats.count !== 1 ? "s" : ""}
							</span>
						}
					>
						<div className="flex flex-col gap-4">
							<MetricGroup>
								<MetricCard
									icon={Bike}
									label="Rides"
									value={activityStats.count}
									unit={activityStats.count !== 1 ? "rides" : "ride"}
									color="#6aa6ff"
								/>
								<MetricCard
									icon={Clock}
									label="Total Duration"
									value={activityStats.totalDurationFormatted}
									unit=""
									color="#a3c6ff"
								/>
								<MetricCard
									icon={Route}
									label="Total Distance"
									value={activityStats.totalDistanceKm ?? "N/A"}
									unit={activityStats.totalDistanceKm != null ? "km" : ""}
									color="#22c55e"
								/>
								<MetricCard
									icon={Flame}
									label="Total Work"
									value={
										activityStats.totalWork != null
											? Math.round(activityStats.totalWork / 1000)
											: "N/A"
									}
									unit={activityStats.totalWork != null ? "kJ" : ""}
									color="#ec4899"
								/>
							</MetricGroup>

							<MetricGroup label="Power">
								<MetricCard
									icon={Zap}
									label="Avg Power"
									value={activityStats.avgPower ?? "N/A"}
									unit={activityStats.avgPower != null ? "W" : ""}
									subValue={
										activityStats.maxPower != null
											? `Max: ${activityStats.maxPower} W`
											: undefined
									}
									color="#6aa6ff"
								/>
								<MetricCard
									icon={Zap}
									label="Normalized Power"
									value={activityStats.normalizedPower ?? "N/A"}
									unit={activityStats.normalizedPower != null ? "W" : ""}
									color="#4f8ff7"
								/>
								<MetricCard
									icon={TrendingUp}
									label="Peak 1 min"
									value={activityStats.peak1minPower ?? "N/A"}
									unit={activityStats.peak1minPower != null ? "W" : ""}
									color="#f59e0b"
								/>
								<MetricCard
									icon={TrendingUp}
									label="Peak 5 min"
									value={activityStats.peak5minPower ?? "N/A"}
									unit={activityStats.peak5minPower != null ? "W" : ""}
									color="#f97316"
								/>
								<MetricCard
									icon={TrendingUp}
									label="Peak 20 min"
									value={activityStats.peak20minPower ?? "N/A"}
									unit={activityStats.peak20minPower != null ? "W" : ""}
									color="#fb7185"
								/>
							</MetricGroup>

							<MetricGroup label="Heart rate & cadence">
								<MetricCard
									icon={Heart}
									label="Avg Heart Rate"
									value={activityStats.avgHeartRate ?? "N/A"}
									unit={activityStats.avgHeartRate != null ? "bpm" : ""}
									subValue={
										activityStats.maxHeartRate != null
											? `Max: ${activityStats.maxHeartRate} bpm`
											: undefined
									}
									color="#ef4444"
								/>
								<MetricCard
									icon={Gauge}
									label="Avg Cadence"
									value={activityStats.avgCadence ?? "N/A"}
									unit={activityStats.avgCadence != null ? "rpm" : ""}
									color="#06b6d4"
								/>
								<MetricCard
									icon={Gauge}
									label="Normalized Cadence"
									value={activityStats.normalizedCadence ?? "N/A"}
									unit={activityStats.normalizedCadence != null ? "rpm" : ""}
									color="#06b6d4"
								/>
							</MetricGroup>

							<MetricGroup label="Fitness estimates">
								<MetricCard
									icon={Zap}
									label="Est. FTP"
									value={data.estimatedFtp ?? "N/A"}
									unit={data.estimatedFtp != null ? "W" : ""}
									color="#eab308"
								/>
								<MetricCard
									icon={Wind}
									label="Est. VO₂max"
									value={data.estimatedVo2max ?? "N/A"}
									unit={data.estimatedVo2max != null ? "ml/kg/min" : ""}
									color="#14b8a6"
								/>
							</MetricGroup>
						</div>
					</Section>
				)}

				{activityStats && hasActivities && (
					<Section label="Zones">
						<ZonesCard />
					</Section>
				)}

				{showHeatmapSection && (
					<Section
						label="Heatmap"
						meta={
							<>
								{heatmapLoading && (
									<Loader2 className="h-3.5 w-3.5 animate-spin text-[#6aa6ff]" />
								)}
								{hasHeatmap && (
									<span className="text-xs text-[#6f747e]">
										{heatmapPoints.length.toLocaleString()} GPS points
									</span>
								)}
								{hasHeatmap && (
									<button
										type="button"
										onClick={() => setShowMap((prev) => !prev)}
										className="flex cursor-pointer items-center gap-1 rounded-lg border border-[rgba(255,255,255,0.08)] bg-[#1c1e23]/70 px-2 py-1 text-xs text-[#9ca1ab] transition-colors hover:border-[rgba(255,255,255,0.14)] hover:text-[#f3f4f6]"
									>
										{showMap ? "Hide map" : "Show map"}
										<ChevronDown
											className={`h-3.5 w-3.5 transition-transform duration-200 ${showMap ? "rotate-180" : ""}`}
										/>
									</button>
								)}
							</>
						}
					>
						{heatmapError ? (
							<div className="flex items-center gap-3 rounded-2xl border border-[#f59e0b]/20 bg-[#f59e0b]/10 px-4 py-3 text-sm font-medium text-[#fcd34d]">
								<AlertCircle className="h-4 w-4 shrink-0" />
								{heatmapError}
							</div>
						) : !heatmapData && heatmapLoading ? (
							<div className="flex h-40 items-center justify-center gap-2 rounded-2xl border border-[rgba(255,255,255,0.08)] bg-[#1c1e23]/40 text-sm text-[#9ca1ab]">
								<Loader2 className="h-4 w-4 animate-spin" />
								Loading heatmap…
							</div>
						) : showMap && hasHeatmap ? (
							<ErrorBoundary>
								<Suspense
									fallback={<PageLoader className="h-[420px] sm:h-[520px]" />}
								>
									<HeatmapMap points={heatmapPoints} />
								</Suspense>
							</ErrorBoundary>
						) : null}
					</Section>
				)}
			</div>
		</div>
	);
}
