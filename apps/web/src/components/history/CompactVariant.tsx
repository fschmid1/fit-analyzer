import {
	ActivitySourceIcon,
	HistoryDeleteButton,
	SportTile,
	getEntryMetrics,
} from "./HistoryShared";
import {
	type HistoryEntry,
	type HistoryMonthGroup,
	entrySubtitle,
	entryTitle,
	formatDate,
	formatDistance,
	formatDuration,
	formatShortDate,
	formatWeekdayShort,
	groupCountLabel,
} from "./historyUtils";

interface CompactVariantProps {
	groups: HistoryMonthGroup[];
	deletingId: string | null;
	onSelect: (id: string) => void;
	onRequestDelete: (entry: HistoryEntry) => void;
}

function CompactMetric({ label, value }: { label: string; value: string }) {
	const empty = value === "—";
	return (
		<div className="pointer-events-none relative z-10 min-w-0">
			<span className="block text-[10px] font-medium uppercase tracking-wider text-[#6f747e] lg:hidden">
				{label}
			</span>
			<span
				className={`block truncate text-xs font-medium lg:text-sm ${
					empty ? "text-[#6f747e]" : "text-[#f3f4f6]"
				}`}
			>
				{value}
			</span>
		</div>
	);
}

function CompactRow({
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
	const timeMetric = metrics[0];
	const distanceMetric = metrics[1];
	const heartRateMetric = isRide ? metrics[3] : metrics[2];
	const effortMetric = isRide ? metrics[2] : metrics[3];
	const title = entryTitle(entry);
	const subtitle = entrySubtitle(entry);

	return (
		<div className="group relative grid grid-cols-2 items-center gap-x-3 gap-y-2 px-4 py-3 transition-colors duration-150 hover:bg-white/[0.025] lg:grid-cols-[5.5rem_minmax(0,1fr)_5.25rem_5.25rem_5.25rem_7.5rem_2.75rem] lg:gap-3">
			{isRide && (
				<button
					type="button"
					onClick={() => onSelect(entry.id)}
					aria-label={`Open ride from ${formatDate(entry.date)}`}
					className="absolute inset-0 z-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#6aa6ff]/60"
				/>
			)}

			<div className="pointer-events-none relative z-10 hidden lg:block">
				<p className="text-xs font-medium text-[#f3f4f6]">
					{formatShortDate(entry.date)}
				</p>
				<p className="mt-0.5 text-[10px] uppercase tracking-wider text-[#6f747e]">
					{formatWeekdayShort(entry.date)}
				</p>
			</div>

			<div className="pointer-events-none relative z-10 col-span-2 flex min-w-0 items-center gap-3 pr-10 lg:col-span-1 lg:pr-0">
				<SportTile entry={entry} size="sm" />
				<div className="min-w-0">
					<div className="flex min-w-0 items-center gap-2">
						<p className="truncate text-sm font-medium text-[#f3f4f6]">
							{title}
						</p>
						{isRide && <ActivitySourceIcon activity={entry.activity} />}
					</div>
					<p className="mt-0.5 truncate text-[11px] text-[#9ca1ab]">
						<span className="lg:hidden">{formatShortDate(entry.date)} · </span>
						{subtitle}
					</p>
				</div>
			</div>

			<CompactMetric label={timeMetric.label} value={timeMetric.value} />
			<CompactMetric
				label={distanceMetric.label}
				value={distanceMetric.value}
			/>
			<CompactMetric
				label={heartRateMetric.label}
				value={heartRateMetric.value}
			/>
			<CompactMetric label={effortMetric.label} value={effortMetric.value} />

			<div className="absolute right-2 top-2 z-20 lg:static lg:flex lg:items-center lg:justify-end">
				{isRide && (
					<HistoryDeleteButton
						label={`Delete ride from ${formatDate(entry.date)}`}
						isDeleting={isDeleting}
						onClick={() => onRequestDelete(entry)}
					/>
				)}
			</div>
		</div>
	);
}

export function CompactVariant({
	groups,
	deletingId,
	onSelect,
	onRequestDelete,
}: CompactVariantProps) {
	return (
		<div className="flex flex-col gap-4">
			{groups.map((group) => (
				<section
					key={group.key}
					className="overflow-hidden rounded-2xl border border-[rgba(255,255,255,0.08)] bg-[#1c1e23]/70"
				>
					<div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 border-b border-white/[0.06] bg-white/[0.02] px-4 py-3">
						<div className="flex flex-wrap items-baseline gap-x-2.5 gap-y-0.5">
							<h3 className="text-sm font-semibold text-[#f3f4f6]">
								{group.label}
							</h3>
							<span className="text-xs text-[#6f747e]">
								{groupCountLabel(group)}
							</span>
						</div>
						<div className="flex items-center gap-2 text-xs text-[#9ca1ab]">
							<span>{formatDuration(group.totalDurationSeconds)}</span>
							{group.totalDistanceKm > 0 && (
								<>
									<span className="text-[#3f434c]">·</span>
									<span>{formatDistance(group.totalDistanceKm)}</span>
								</>
							)}
						</div>
					</div>

					<div className="hidden grid-cols-[5.5rem_minmax(0,1fr)_5.25rem_5.25rem_5.25rem_7.5rem_2.75rem] items-center gap-3 border-b border-white/[0.05] px-4 py-2 text-[10px] font-semibold uppercase tracking-wider text-[#6f747e] lg:grid">
						<span>Date</span>
						<span>Session</span>
						<span>Time</span>
						<span>Distance</span>
						<span>Avg HR</span>
						<span>Power / load</span>
						<span />
					</div>

					<div className="divide-y divide-white/[0.05]">
						{group.entries.map((entry) => (
							<CompactRow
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
