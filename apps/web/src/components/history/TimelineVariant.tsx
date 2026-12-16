import { ChevronRight } from "lucide-react";
import {
	ActivitySourceIcon,
	HistoryDeleteButton,
	MonthSectionHeader,
	SportTile,
	SwipeToDelete,
	getEntryMetrics,
} from "./HistoryShared";
import {
	type HistoryEntry,
	type HistoryMonthGroup,
	entrySubtitle,
	entryTitle,
	formatDate,
	formatDayNumber,
	formatShortDate,
	formatWeekdayShort,
} from "./historyUtils";

interface TimelineVariantProps {
	groups: HistoryMonthGroup[];
	deletingId: string | null;
	onSelect: (id: string) => void;
	onRequestDelete: (entry: HistoryEntry) => void;
}

function TimelineRow({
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
	const subtitle = entrySubtitle(entry);

	const content = (
		<>
			<div className="hidden w-9 shrink-0 flex-col items-center sm:flex">
				<span className="text-lg font-semibold leading-none text-[#f3f4f6]">
					{formatDayNumber(entry.date)}
				</span>
				<span className="mt-1 text-[10px] font-medium uppercase tracking-wider text-[#6f747e]">
					{formatWeekdayShort(entry.date)}
				</span>
			</div>

			<SportTile entry={entry} />

			<div className="min-w-0 flex-1">
				<div className="flex min-w-0 items-center gap-2">
					<p className="truncate text-sm font-semibold text-[#f3f4f6]">
						{title}
					</p>
					{isRide && <ActivitySourceIcon activity={entry.activity} />}
					<span className="shrink-0 text-xs text-[#6f747e] sm:hidden">
						· {formatShortDate(entry.date)}
					</span>
				</div>
				<p className="mt-0.5 truncate text-xs text-[#9ca1ab]">{subtitle}</p>

				<div className="mt-2 flex flex-wrap gap-x-3 gap-y-1 md:hidden">
					{metrics.map((metric) => {
						const Icon = metric.icon;
						const empty = metric.value === "—";
						return (
							<span
								key={metric.label}
								className={`inline-flex items-center gap-1 text-xs ${
									empty ? "text-[#6f747e]" : "text-[#c5c9d1]"
								}`}
							>
								<Icon
									className="h-3 w-3"
									style={{ color: empty ? "#6f747e" : metric.color }}
								/>
								{metric.value}
							</span>
						);
					})}
				</div>
			</div>

			<div className="hidden shrink-0 items-center gap-5 md:flex">
				{metrics.map((metric) => (
					<div key={metric.label} className="w-[4.75rem]">
						<p className="text-[10px] font-medium uppercase tracking-wider text-[#6f747e]">
							{metric.label}
						</p>
						<p
							className={`mt-0.5 whitespace-nowrap text-xs font-semibold ${
								metric.value === "—" ? "text-[#6f747e]" : "text-[#f3f4f6]"
							}`}
						>
							{metric.value}
						</p>
					</div>
				))}
			</div>

			{isRide && (
				<ChevronRight className="hidden h-4 w-4 shrink-0 text-[#4f545f] transition-colors group-hover:text-[#9ca1ab] md:block" />
			)}
		</>
	);

	const contentClassName =
		"flex min-w-0 flex-1 items-start gap-3 p-4 text-left sm:items-center";

	return (
		<SwipeToDelete
			onRequestDelete={() => onRequestDelete(entry)}
			className="rounded-2xl border border-[rgba(255,255,255,0.08)]"
		>
			<div className="group flex items-stretch">
				{isRide ? (
					<button
						type="button"
						onClick={() => onSelect(entry.id)}
						className={`${contentClassName} cursor-pointer`}
					>
						{content}
					</button>
				) : (
					<div className={contentClassName}>{content}</div>
				)}

				{isRide && (
					<div className="flex items-center pr-2 sm:pr-3">
						<HistoryDeleteButton
							label={`Delete ride from ${formatDate(entry.date)}`}
							isDeleting={isDeleting}
							onClick={() => onRequestDelete(entry)}
						/>
					</div>
				)}
			</div>
		</SwipeToDelete>
	);
}

export function TimelineVariant({
	groups,
	deletingId,
	onSelect,
	onRequestDelete,
}: TimelineVariantProps) {
	return (
		<div className="flex flex-col gap-7">
			{groups.map((group) => (
				<section key={group.key}>
					<MonthSectionHeader group={group} />
					<div className="flex flex-col gap-2">
						{group.entries.map((entry) => (
							<TimelineRow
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
