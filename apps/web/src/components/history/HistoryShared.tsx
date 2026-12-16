import type { ReactNode } from "react";
import { useRef } from "react";
import { useDrag } from "@use-gesture/react";
import {
	Activity,
	Bike,
	Clock,
	Dumbbell,
	Flame,
	Footprints,
	Heart,
	LayoutGrid,
	type LucideIcon,
	ListTree,
	Loader2,
	Route,
	Search,
	Table2,
	Trash2,
	Waves,
	X,
	Zap,
} from "lucide-react";
import type { ActivityListItem } from "@fit-analyzer/shared";
import { AnimatedButton } from "../AnimatedButton";
import {
	RIDE_COLOR,
	type HistoryEntry,
	type HistoryFilter,
	type HistoryMonthGroup,
	type HistoryVariant,
	formatDistance,
	formatDuration,
	groupCountLabel,
	sportColor,
} from "./historyUtils";

export interface HistoryMetric {
	label: string;
	value: string;
	sub?: string;
	icon: LucideIcon;
	color: string;
}

export function getEntryMetrics(entry: HistoryEntry): HistoryMetric[] {
	if (entry.kind === "ride") {
		const summary = entry.activity.summary;
		return [
			{
				label: "Time",
				value: formatDuration(summary.totalTimerTime),
				icon: Clock,
				color: "#a3c6ff",
			},
			{
				label: "Distance",
				value: formatDistance(summary.totalDistanceKm),
				icon: Route,
				color: "#22c55e",
			},
			{
				label: "Avg power",
				value: summary.avgPower != null ? `${summary.avgPower} W` : "—",
				sub:
					summary.normalizedPower != null
						? `NP ${summary.normalizedPower} W`
						: undefined,
				icon: Zap,
				color: "#6aa6ff",
			},
			{
				label: "Avg HR",
				value:
					summary.avgHeartRate != null ? `${summary.avgHeartRate} bpm` : "—",
				icon: Heart,
				color: "#ef4444",
			},
		];
	}

	const session = entry.session;
	const effortMetric: HistoryMetric =
		session.trainingLoad != null
			? {
					label: "Load",
					value: `${Math.round(session.trainingLoad)} load`,
					icon: Flame,
					color: "#f59e0b",
				}
			: session.kgLifted != null
				? {
						label: "Lifted",
						value: `${Math.round(session.kgLifted).toLocaleString("en-US")} kg`,
						icon: Dumbbell,
						color: "#b6d2ff",
					}
				: { label: "Load", value: "—", icon: Flame, color: "#f59e0b" };

	return [
		{
			label: "Time",
			value: formatDuration(session.durationSeconds),
			icon: Clock,
			color: "#a3c6ff",
		},
		{
			label: "Distance",
			value: formatDistance(session.distanceKm),
			icon: Route,
			color: "#22c55e",
		},
		{
			label: "Avg HR",
			value: session.avgHeartRate != null ? `${session.avgHeartRate} bpm` : "—",
			icon: Heart,
			color: "#ef4444",
		},
		effortMetric,
	];
}

export const HISTORY_VARIANTS: {
	id: HistoryVariant;
	label: string;
	description: string;
	icon: LucideIcon;
}[] = [
	{
		id: "compact",
		label: "Compact",
		description: "Dense table for quick scanning",
		icon: Table2,
	},
	{
		id: "timeline",
		label: "Timeline",
		description: "Unified chronological feed grouped by month",
		icon: ListTree,
	},
	{
		id: "cards",
		label: "Cards",
		description: "Overview stats and rich activity cards",
		icon: LayoutGrid,
	},
];

function SportIcon({
	entry,
	color,
	className = "h-4 w-4",
}: {
	entry: HistoryEntry;
	color: string;
	className?: string;
}) {
	if (entry.kind === "ride") {
		return <Bike className={className} style={{ color }} />;
	}
	const sport = entry.session.sport;
	if (sport === "WeightTraining" || sport === "Crossfit") {
		return <Dumbbell className={className} style={{ color }} />;
	}
	if (sport === "Run" || sport === "Walk" || sport === "Hike") {
		return <Footprints className={className} style={{ color }} />;
	}
	if (sport === "Swim" || sport === "Rowing") {
		return <Waves className={className} style={{ color }} />;
	}
	return <Activity className={className} style={{ color }} />;
}

export function SportTile({
	entry,
	size = "md",
}: {
	entry: HistoryEntry;
	size?: "sm" | "md";
}) {
	const color =
		entry.kind === "ride" ? RIDE_COLOR : sportColor(entry.session.sport);
	return (
		<div
			className={`flex shrink-0 items-center justify-center rounded-xl ${
				size === "sm" ? "h-9 w-9" : "h-10 w-10"
			}`}
			style={{ backgroundColor: `${color}1f` }}
		>
			<SportIcon
				entry={entry}
				color={color}
				className={size === "sm" ? "h-4 w-4" : "h-[18px] w-[18px]"}
			/>
		</div>
	);
}

export function ActivitySourceIcon({
	activity,
}: {
	activity: ActivityListItem;
}) {
	return (
		<>
			{activity.stravaActivityId && (
				<span title="Imported from Strava" className="shrink-0">
					<svg
						viewBox="0 0 24 24"
						className="h-3.5 w-3.5 fill-[#fc4c02]"
						aria-hidden="true"
					>
						<title>Imported from Strava</title>
						<path d="M15.387 17.944l-2.089-4.116h-3.065L15.387 24l5.15-10.172h-3.066m-7.008-5.599l2.836 5.598h4.172L10.463 0l-7 13.828h4.169" />
					</svg>
				</span>
			)}
			{activity.wahooActivityId && (
				<span title="Imported from Wahoo" className="shrink-0">
					<svg
						viewBox="0 0 24 24"
						className="h-3.5 w-3.5 fill-[#1ba9d5]"
						aria-hidden="true"
					>
						<title>Imported from Wahoo</title>
						<path d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm0 18c-4.41 0-8-3.59-8-8s3.59-8 8-8 8 3.59 8 8-3.59 8-8 8zm-3-11.5l-2 5.5-2-5.5h-2l3 7h2l3-7h-2zm8 0h-4v7h2v-2.5h2c1.1 0 2-.9 2-2v-.5c0-1.1-.9-2-2-2zm0 2.5h-2v-1h2v1z" />
					</svg>
				</span>
			)}
		</>
	);
}

export function HistoryDeleteButton({
	label,
	isDeleting,
	onClick,
	className = "",
}: {
	label: string;
	isDeleting: boolean;
	onClick: () => void;
	className?: string;
}) {
	return (
		<AnimatedButton
			onClick={onClick}
			aria-label={label}
			title="Delete ride"
			className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-[#6f747e] transition-[color,background-color,opacity] duration-200 hover:bg-red-500/10 hover:text-red-400 sm:opacity-0 sm:group-hover:opacity-100 sm:focus-visible:opacity-100 ${className}`}
		>
			{isDeleting ? (
				<Loader2 className="h-4 w-4 animate-spin" />
			) : (
				<Trash2 className="h-4 w-4" />
			)}
		</AnimatedButton>
	);
}

export function SwipeToDelete({
	onRequestDelete,
	children,
	className = "",
}: {
	onRequestDelete: () => void;
	children: ReactNode;
	className?: string;
}) {
	const swipeRef = useRef<HTMLDivElement>(null);

	useDrag(
		({ active, movement: [mx], velocity: [vx] }) => {
			const el = swipeRef.current;
			if (!el) return;
			const minSwipe = 60;
			const velocityThreshold = 0.3;

			if (!active) {
				const shouldTrigger =
					Math.abs(mx) > minSwipe || Math.abs(vx) > velocityThreshold;
				if (shouldTrigger && mx < 0) {
					onRequestDelete();
				}
				// Always snap back — confirmation dialog handles the rest.
				el.style.transition = "transform 0.25s cubic-bezier(0.32, 0.72, 0, 1)";
				el.style.transform = "translateX(0px)";
			} else {
				el.style.transition = "none";
				const clamped = Math.max(-80, Math.min(mx, 0));
				el.style.transform = `translateX(${clamped}px)`;
			}
		},
		{
			target: swipeRef,
			axis: "x",
			bounds: { left: -80, right: 80 },
			rubberband: true,
			eventOptions: { passive: false },
		},
	);

	return (
		<div className={`relative overflow-hidden ${className}`}>
			{/* Red tint visible while swiping left */}
			<div className="pointer-events-none absolute inset-y-0 right-0 flex w-20 items-center justify-end bg-red-500/10 pr-5 text-red-400/70">
				<Trash2 className="h-4 w-4" />
			</div>
			<div
				ref={swipeRef}
				style={{ touchAction: "pan-y" }}
				className="relative z-10 bg-[#1c1e23]"
			>
				{children}
			</div>
		</div>
	);
}

export function HistoryVariantPicker({
	variant,
	onChange,
}: {
	variant: HistoryVariant;
	onChange: (variant: HistoryVariant) => void;
}) {
	return (
		<fieldset
			aria-label="History layout"
			className="m-0 flex min-w-0 items-center gap-1 rounded-xl border border-[rgba(255,255,255,0.08)] bg-[#1c1e23]/70 p-1"
		>
			{HISTORY_VARIANTS.map((option) => {
				const Icon = option.icon;
				const active = option.id === variant;
				return (
					<button
						key={option.id}
						type="button"
						onClick={() => onChange(option.id)}
						aria-pressed={active}
						title={option.description}
						className={`flex items-center gap-1.5 whitespace-nowrap rounded-lg px-2.5 py-1.5 text-xs font-medium transition-colors duration-150 cursor-pointer ${
							active
								? "bg-[#6aa6ff]/15 text-[#b6d2ff]"
								: "text-[#9ca1ab] hover:bg-white/[0.04] hover:text-[#f3f4f6]"
						}`}
					>
						<Icon className="h-3.5 w-3.5" />
						{option.label}
					</button>
				);
			})}
		</fieldset>
	);
}

export function HistoryToolbar({
	filter,
	onFilterChange,
	query,
	onQueryChange,
	total,
	rides,
	sessions,
}: {
	filter: HistoryFilter;
	onFilterChange: (filter: HistoryFilter) => void;
	query: string;
	onQueryChange: (query: string) => void;
	total: number;
	rides: number;
	sessions: number;
}) {
	const filters: { id: HistoryFilter; label: string; count: number }[] = [
		{ id: "all", label: "All", count: total },
		{ id: "rides", label: "Rides", count: rides },
		{ id: "sessions", label: "Cross-training", count: sessions },
	];

	return (
		<div className="flex flex-col gap-3 rounded-2xl border border-[rgba(255,255,255,0.08)] bg-[#1c1e23]/60 p-2.5 lg:flex-row lg:items-center lg:justify-between">
			<div className="flex flex-wrap items-center gap-1">
				{filters.map((item) => {
					const active = item.id === filter;
					return (
						<button
							key={item.id}
							type="button"
							aria-pressed={active}
							onClick={() => onFilterChange(item.id)}
							className={`flex items-center gap-1.5 whitespace-nowrap rounded-lg px-3 py-1.5 text-xs font-medium transition-colors duration-150 cursor-pointer ${
								active
									? "bg-[#6aa6ff]/15 text-[#b6d2ff]"
									: "text-[#9ca1ab] hover:bg-white/[0.04] hover:text-[#f3f4f6]"
							}`}
						>
							{item.label}
							<span
								className={`rounded-md px-1.5 py-0.5 text-[10px] tabular-nums ${
									active
										? "bg-[#6aa6ff]/15 text-[#b6d2ff]"
										: "bg-white/[0.04] text-[#6f747e]"
								}`}
							>
								{item.count}
							</span>
						</button>
					);
				})}
			</div>

			<label className="relative block w-full lg:w-80">
				<span className="sr-only">Search activity history</span>
				<Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#6f747e]" />
				<input
					type="text"
					inputMode="search"
					value={query}
					onChange={(event) => onQueryChange(event.target.value)}
					placeholder="Search date, sport, place…"
					className="h-9 w-full rounded-xl border border-[rgba(255,255,255,0.08)] bg-[#101114] pl-9 pr-9 text-sm text-[#f3f4f6] placeholder:text-[#6f747e] focus:border-[#6aa6ff]/50 focus:outline-none"
				/>
				{query && (
					<button
						type="button"
						onClick={() => onQueryChange("")}
						aria-label="Clear search"
						className="absolute right-2 top-1/2 flex h-6 w-6 -translate-y-1/2 items-center justify-center rounded-md text-[#6f747e] transition-colors hover:bg-white/[0.06] hover:text-[#f3f4f6] cursor-pointer"
					>
						<X className="h-3.5 w-3.5" />
					</button>
				)}
			</label>
		</div>
	);
}

export function MonthSectionHeader({ group }: { group: HistoryMonthGroup }) {
	return (
		<div className="mb-3 flex flex-wrap items-center justify-between gap-x-4 gap-y-1 px-1">
			<div className="flex flex-wrap items-baseline gap-x-2.5 gap-y-0.5">
				<h3 className="text-base font-semibold text-[#f3f4f6]">
					{group.label}
				</h3>
				<span className="text-xs text-[#6f747e]">{groupCountLabel(group)}</span>
			</div>
			<div className="flex items-center gap-2 text-xs text-[#9ca1ab]">
				<span className="flex items-center gap-1">
					<Clock className="h-3 w-3 text-[#6f747e]" />
					{formatDuration(group.totalDurationSeconds)}
				</span>
				{group.totalDistanceKm > 0 && (
					<>
						<span className="text-[#3f434c]">·</span>
						<span className="flex items-center gap-1">
							<Route className="h-3 w-3 text-[#6f747e]" />
							{formatDistance(group.totalDistanceKm)}
						</span>
					</>
				)}
			</div>
		</div>
	);
}
