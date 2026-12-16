import { useCallback, useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { Bike, Loader2, Search, Trash2, Upload } from "lucide-react";
import type {
	ActivityListItem,
	CrossTrainingSession,
} from "@fit-analyzer/shared";
import { AnimatedButton } from "./AnimatedButton";
import { CardsVariant } from "./history/CardsVariant";
import { CompactVariant } from "./history/CompactVariant";
import { HistoryToolbar, HistoryVariantPicker } from "./history/HistoryShared";
import { TimelineVariant } from "./history/TimelineVariant";
import {
	type HistoryEntry,
	type HistoryFilter,
	type HistoryVariant,
	buildHistoryEntries,
	filterHistoryEntries,
	formatDate,
	groupEntriesByMonth,
	summarizeHistory,
} from "./history/historyUtils";
import { loadHistoryVariant, saveHistoryVariant } from "../lib/storage";

interface ActivityHistoryProps {
	activities: ActivityListItem[];
	/** Completed non-ride sessions (gym, runs, swims) from intervals.icu. */
	sessions: CrossTrainingSession[];
	loading: boolean;
	onSelect: (id: string) => void;
	onDelete: (id: string) => void;
	onUploadNew: () => void;
}

function getInitialVariant(): HistoryVariant {
	const stored = loadHistoryVariant();
	return stored === "timeline" || stored === "cards" || stored === "compact"
		? stored
		: "compact";
}

export function ActivityHistory({
	activities,
	sessions,
	loading,
	onSelect,
	onDelete,
	onUploadNew,
}: ActivityHistoryProps) {
	const [variant, setVariant] = useState<HistoryVariant>(getInitialVariant);
	const [filter, setFilter] = useState<HistoryFilter>("all");
	const [query, setQuery] = useState("");
	const [deletingId, setDeletingId] = useState<string | null>(null);
	const [confirmDelete, setConfirmDelete] = useState<{
		id: string;
		date: string;
	} | null>(null);

	const entries = useMemo(
		() => buildHistoryEntries(activities, sessions),
		[activities, sessions],
	);
	const filteredEntries = useMemo(
		() => filterHistoryEntries(entries, filter, query),
		[entries, filter, query],
	);
	const groups = useMemo(
		() => groupEntriesByMonth(filteredEntries),
		[filteredEntries],
	);
	const allSummary = useMemo(() => summarizeHistory(entries), [entries]);
	const summary = useMemo(
		() => summarizeHistory(filteredEntries),
		[filteredEntries],
	);
	const hasActiveFilters = filter !== "all" || query.trim() !== "";

	const handleVariantChange = useCallback((next: HistoryVariant) => {
		setVariant(next);
		saveHistoryVariant(next);
	}, []);

	const handleDelete = useCallback(
		async (id: string) => {
			setDeletingId(id);
			try {
				await onDelete(id);
			} finally {
				setDeletingId(null);
			}
		},
		[onDelete],
	);

	const handleRequestDelete = useCallback((entry: HistoryEntry) => {
		if (entry.kind !== "ride") return;
		setConfirmDelete({ id: entry.id, date: entry.date });
	}, []);

	const handleConfirmDelete = useCallback(() => {
		if (!confirmDelete) return;
		const { id } = confirmDelete;
		setConfirmDelete(null);
		void handleDelete(id);
	}, [confirmDelete, handleDelete]);

	const clearFilters = useCallback(() => {
		setFilter("all");
		setQuery("");
	}, []);

	useEffect(() => {
		if (!confirmDelete) return;
		const handleKeyDown = (event: KeyboardEvent) => {
			if (event.key === "Escape") {
				setConfirmDelete(null);
			}
		};
		window.addEventListener("keydown", handleKeyDown);
		return () => window.removeEventListener("keydown", handleKeyDown);
	}, [confirmDelete]);

	if (loading) {
		return (
			<div className="flex flex-1 items-center justify-center">
				<Loader2 className="h-8 w-8 animate-spin text-[#6aa6ff]" />
			</div>
		);
	}

	if (entries.length === 0) {
		return (
			<div className="flex flex-1 flex-col items-center justify-center gap-5 p-8 text-center">
				<div className="flex h-14 w-14 items-center justify-center rounded-2xl border border-[#6aa6ff]/15 bg-[#6aa6ff]/10">
					<Bike className="h-6 w-6 text-[#6aa6ff]" />
				</div>
				<div>
					<p className="text-lg font-semibold text-[#f3f4f6]">
						No activities yet
					</p>
					<p className="mt-1 max-w-xs text-sm text-[#9ca1ab]">
						Upload a .fit file or connect intervals.icu in Settings to start
						building your history.
					</p>
				</div>
				<AnimatedButton
					onClick={onUploadNew}
					className="rounded-xl bg-[#6aa6ff] px-6 py-3 text-sm font-medium text-[#0c111b] transition-colors duration-200 hover:bg-[#7fb3ff] cursor-pointer"
				>
					Upload FIT File
				</AnimatedButton>
			</div>
		);
	}

	return (
		<div className="flex-1 overflow-y-auto p-4 sm:p-6 lg:p-8 animate-[fadeIn_0.4s_ease-out]">
			<div className="mx-auto flex max-w-[1440px] flex-col gap-5 sm:gap-6">
				<header className="flex flex-col gap-4">
					<div className="flex flex-wrap items-start justify-between gap-4">
						<div className="min-w-0">
							<p className="text-[11px] font-semibold uppercase tracking-[0.18em] text-[#6aa6ff]/80">
								Training log
							</p>
							<h2 className="mt-1 text-2xl font-bold text-[#f3f4f6]">
								Activity History
							</h2>
							<p className="mt-1 max-w-2xl text-sm text-[#9ca1ab]">
								Rides and cross-training, organized by month.
							</p>
						</div>

						<div className="flex flex-wrap items-center gap-2">
							<HistoryVariantPicker
								variant={variant}
								onChange={handleVariantChange}
							/>
							<AnimatedButton
								onClick={onUploadNew}
								className="flex items-center gap-1.5 rounded-xl bg-[#6aa6ff] px-4 py-2 text-sm font-medium text-[#0c111b] transition-colors duration-200 hover:bg-[#7fb3ff] cursor-pointer"
							>
								<Upload className="h-4 w-4" />
								Upload New
							</AnimatedButton>
						</div>
					</div>

					<HistoryToolbar
						filter={filter}
						onFilterChange={setFilter}
						query={query}
						onQueryChange={setQuery}
						total={entries.length}
						rides={allSummary.rides}
						sessions={allSummary.sessions}
					/>
				</header>

				{groups.length === 0 ? (
					<div className="flex flex-col items-center gap-3 rounded-2xl border border-dashed border-[rgba(255,255,255,0.1)] bg-[#1a1b20]/50 px-6 py-14 text-center">
						<div className="flex h-11 w-11 items-center justify-center rounded-xl bg-white/[0.04] text-[#6f747e]">
							<Search className="h-5 w-5" />
						</div>
						<div>
							<p className="text-sm font-medium text-[#f3f4f6]">
								No entries match your filters
							</p>
							<p className="mt-1 text-xs text-[#9ca1ab]">
								Try a different search or show all training types.
							</p>
						</div>
						{hasActiveFilters && (
							<button
								type="button"
								onClick={clearFilters}
								className="rounded-lg border border-[#6aa6ff]/25 bg-[#6aa6ff]/10 px-3 py-1.5 text-xs font-medium text-[#b6d2ff] transition-colors hover:bg-[#6aa6ff]/20 cursor-pointer"
							>
								Clear filters
							</button>
						)}
					</div>
				) : variant === "timeline" ? (
					<TimelineVariant
						groups={groups}
						deletingId={deletingId}
						onSelect={onSelect}
						onRequestDelete={handleRequestDelete}
					/>
				) : variant === "cards" ? (
					<CardsVariant
						groups={groups}
						summary={summary}
						deletingId={deletingId}
						onSelect={onSelect}
						onRequestDelete={handleRequestDelete}
					/>
				) : (
					<CompactVariant
						groups={groups}
						deletingId={deletingId}
						onSelect={onSelect}
						onRequestDelete={handleRequestDelete}
					/>
				)}
			</div>

			{confirmDelete &&
				createPortal(
					<div className="fixed inset-0 z-[90] flex items-center justify-center bg-black/60 p-4 backdrop-blur-[2px]">
						<dialog
							open
							aria-modal="true"
							aria-labelledby="delete-history-title"
							className="m-0 w-full max-w-sm rounded-2xl border border-[rgba(255,255,255,0.12)] bg-[#1c1e23] p-5 text-left text-[#f3f4f6] shadow-2xl shadow-black/40"
						>
							<div className="flex items-start gap-3">
								<div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-red-500/10 text-red-400">
									<Trash2 className="h-5 w-5" />
								</div>
								<div>
									<h3
										id="delete-history-title"
										className="text-sm font-semibold text-[#f3f4f6]"
									>
										Delete ride?
									</h3>
									<p className="mt-1 text-xs leading-relaxed text-[#9ca1ab]">
										This removes the ride from {formatDate(confirmDelete.date)}{" "}
										and its analysis. This cannot be undone.
									</p>
								</div>
							</div>
							<div className="mt-5 flex justify-end gap-2">
								<button
									type="button"
									onClick={() => setConfirmDelete(null)}
									className="rounded-lg px-3 py-1.5 text-xs font-medium text-[#9ca1ab] transition-colors hover:bg-[#272a31] hover:text-[#f3f4f6] cursor-pointer"
								>
									Cancel
								</button>
								<button
									type="button"
									onClick={handleConfirmDelete}
									className="rounded-lg border border-rose-500/20 bg-rose-500/10 px-3 py-1.5 text-xs font-medium text-rose-400 transition-colors hover:bg-rose-500/20 cursor-pointer"
								>
									Delete
								</button>
							</div>
						</dialog>
					</div>,
					document.body,
				)}
		</div>
	);
}
