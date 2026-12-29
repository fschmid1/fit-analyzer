import { ArrowUpRight, Bike, Clock, Dumbbell, Route } from "lucide-react";
import {
	ActivitySourceIcon,
	HistoryDeleteButton,
	MonthSectionHeader,
	SportTile,
	getEntryMetrics,
} from "./HistoryShared";
import {
	type HistoryEntry,
	type HistoryMonthGroup,
	type HistorySummary,
	entrySubtitle,
	entryTitle,
	formatDate,
	formatDistance,
	formatDuration,
	formatShortDate,
	formatWeekdayShort,
	sessionSource,
} from "./historyUtils";

interface CardsVariantProps {
	groups: HistoryMonthGroup[];
	summary: HistorySummary;
	deletingId: string | null;
	onSelect: (id: string) => void;
	onRequestDelete: (entry: HistoryEntry) => void;
}

function SummaryTiles({ summary }: { summary: HistorySummary }) {
	const tiles = [
		{
			label: "Rides",
			value: String(summary.rides),
			sub: "recorded",
			icon: Bike,
			color: "#6aa6ff",
		},
		{
			label: "Cross-training",
			value: String(summary.sessions),
			sub: summary.sessions === 1 ? "session" : "sessions",
			icon: Dumbbell,
			color: "#f59e0b",
		},
		{
			label: "Total time",
			value: formatDuration(summary.totalDurationSeconds),
			sub: "across all entries",
			icon: Clock,
			color: "#a3c6ff",
		},
		{
			label: "Distance",
			value:
				summary.totalDistanceKm > 0
					? formatDistance(summary.totalDistanceKm)
					: "—",
			sub: "recorded distance",
			icon: Route,
			color: "#22c55e",
		},
	];

	return (
		<div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
			{tiles.map((tile) => {
				const Icon = tile.icon;
				return (
					<div
						key={tile.label}
						className="flex min-w-0 flex-col gap-2 rounded-2xl border border-[rgba(255,255,255,0.08)] bg-[#1c1e23]/70 p-3 sm:flex-row sm:items-center sm:gap-3 sm:p-4"
					>
						<div
							className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl sm:h-10 sm:w-10"
							style={{ backgroundColor: `${tile.color}1f` }}
						>
							<Icon
								className="h-[18px] w-[18px]"
								style={{ color: tile.color }}
							/>
						</div>
						<div className="min-w-0">
							<p className="text-[10px] font-semibold uppercase tracking-wider text-[#6f747e]">
								{tile.label}
							</p>
							<p className="mt-0.5 text-lg font-bold leading-tight text-[#f3f4f6] sm:text-2xl">
								{tile.value}
							</p>
							<p className="mt-0.5 truncate text-[11px] text-[#9ca1ab]">
								{tile.sub}
							</p>
						</div>
					</div>
				);
			})}
		</div>
	);
}

function HistoryCard({
	entry,
	isDeleting,
	onSelect,
	onRequestDelete,
}: {
	entry: HistoryEntry;
	isDeleting: boolean;
	onSelect: (id: string) => void;
	onRequestDelete: (entry: HistoryEntry) => void;
}) {
	const isRide = entry.kind === "ride";
	const metrics = getEntryMetrics(entry);
	const title = entryTitle(entry);
	const dateLabel = `${formatWeekdayShort(entry.date)}, ${formatShortDate(entry.date)}`;
	const subtitle = `${dateLabel} · ${entrySubtitle(entry)}`;

	const body = (
		<>
			<div className="flex items-start gap-3 pr-9">
				<SportTile entry={entry} />
				<div className="min-w-0 flex-1">
					<div className="flex min-w-0 items-center gap-2">
						<p className="truncate text-sm font-semibold text-[#f3f4f6]">
							{title}
						</p>
						{isRide && <ActivitySourceIcon activity={entry.activity} />}
					</div>
					<p className="mt-0.5 truncate text-xs text-[#9ca1ab]">{subtitle}</p>
				</div>
			</div>

			<div className="mt-4 grid grid-cols-2 gap-2">
				{metrics.map((metric) => {
					const Icon = metric.icon;
					const empty = metric.value === "—";
					return (
						<div
							key={metric.label}
							className="min-w-0 rounded-xl border border-white/[0.04] bg-[#14161a]/60 px-2.5 py-2"
						>
							<div className="flex items-center gap-1.5">
								<Icon
									className="h-3 w-3 shrink-0"
									style={{ color: empty ? "#6f747e" : metric.color }}
								/>
								<p className="truncate text-[10px] font-medium uppercase tracking-wider text-[#6f747e]">
									{metric.label}
								</p>
							</div>
							<p
								className={`mt-1 truncate text-sm font-semibold ${
									empty ? "text-[#6f747e]" : "text-[#f3f4f6]"
								}`}
							>
								{metric.value}
							</p>
							{metric.sub && (
								<p className="mt-0.5 truncate text-[10px] text-[#9ca1ab]">
									{metric.sub}
								</p>
							)}
						</div>
					);
				})}
			</div>

			{!isRide && entry.session.tags.length > 0 && (
				<div className="mt-3 flex flex-wrap gap-1">
					{entry.session.tags.map((tag) => (
						<span
							key={tag}
							className="rounded-md border border-[rgba(255,255,255,0.09)] bg-[#6aa6ff]/10 px-1.5 py-0.5 text-[10px] text-[#b6d2ff]"
						>
							#{tag}
						</span>
					))}
				</div>
			)}

			{!isRide && entry.session.description && (
				<p
					className="mt-3 line-clamp-2 whitespace-pre-line text-xs leading-relaxed text-[#9ca1ab]"
					title={entry.session.description}
				>
					{entry.session.description}
				</p>
			)}

			<div className="mt-auto flex items-center justify-between gap-2 pt-4 text-[11px]">
				{isRide ? (
					<>
						<span className="font-medium text-[#6aa6ff]">Open analysis</span>
						<ArrowUpRight className="h-3.5 w-3.5 text-[#6aa6ff] transition-transform duration-200 group-hover:-translate-y-0.5 group-hover:translate-x-0.5" />
					</>
				) : (
					<span className="text-[#6f747e]">
						Read-only · {sessionSource(entry.session)}
					</span>
				)}
			</div>
		</>
	);

	return (
		<article className="group relative flex flex-col rounded-2xl border border-[rgba(255,255,255,0.08)] bg-[#1c1e23]/70 transition-[border-color,background-color] duration-200 hover:border-[rgba(255,255,255,0.14)] hover:bg-[#1e2127]">
			{isRide ? (
				<button
					type="button"
					onClick={() => onSelect(entry.id)}
					className="flex h-full flex-col p-4 text-left cursor-pointer"
				>
					{body}
				</button>
			) : (
				<div className="flex h-full flex-col p-4">{body}</div>
			)}

			{isRide && (
				<div className="absolute right-2 top-2 z-20">
					<HistoryDeleteButton
						label={`Delete ride from ${formatDate(entry.date)}`}
						isDeleting={isDeleting}
						onClick={() => onRequestDelete(entry)}
					/>
				</div>
			)}
		</article>
	);
}

export function CardsVariant({
	groups,
	summary,
	deletingId,
	onSelect,
	onRequestDelete,
}: CardsVariantProps) {
	return (
		<div className="flex flex-col gap-7">
			<SummaryTiles summary={summary} />

			{groups.map((group) => (
				<section key={group.key}>
					<MonthSectionHeader group={group} />
					<div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
						{group.entries.map((entry) => (
							<HistoryCard
								key={`${entry.kind}-${entry.id}`}
								entry={entry}
								isDeleting={deletingId === entry.id}
								onSelect={onSelect}
								onRequestDelete={onRequestDelete}
							/>
						))}
					</div>
				</section>
			))}
		</div>
	);
}
