import { useCallback, useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { CheckCheck, Inbox as InboxIcon, Loader2 } from "lucide-react";
import type { CheckinKind, CoachCheckin } from "@fit-analyzer/shared";
import { PROACTIVE_KIND_LABELS } from "@fit-analyzer/shared";
import { CheckinCard } from "../components/CheckinCard";
import {
	dismissCheckin,
	fetchCheckin,
	fetchCheckins,
	markAllCheckinsRead,
	markCheckinRead,
} from "../lib/api";
import { formatDay } from "../lib/formatters";
import { notifyCheckinsChanged } from "../hooks/useUnreadCheckins";

const FILTERS: Array<{ value: CheckinKind | "all"; label: string }> = [
	{ value: "all", label: "All" },
	{ value: "ride_debrief", label: PROACTIVE_KIND_LABELS.ride_debrief },
	{ value: "readiness", label: PROACTIVE_KIND_LABELS.readiness },
	{ value: "missed_workout", label: PROACTIVE_KIND_LABELS.missed_workout },
];

function sortCheckins(list: CoachCheckin[]): CoachCheckin[] {
	return [...list].sort(
		(a, b) =>
			b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id),
	);
}

function mergeCheckins(
	existing: CoachCheckin[],
	incoming: CoachCheckin[],
): CoachCheckin[] {
	const byId = new Map(existing.map((c) => [c.id, c]));
	for (const checkin of incoming) byId.set(checkin.id, checkin);
	return sortCheckins([...byId.values()]);
}

export function InboxPage() {
	const [searchParams] = useSearchParams();
	const deepLinkId = searchParams.get("checkin");
	const [checkins, setCheckins] = useState<CoachCheckin[]>([]);
	const [unreadCount, setUnreadCount] = useState(0);
	const [nextCursor, setNextCursor] = useState<string | null>(null);
	const [loadingMore, setLoadingMore] = useState(false);
	const [loading, setLoading] = useState(true);
	const [error, setError] = useState<string | null>(null);
	const [filter, setFilter] = useState<CheckinKind | "all">("all");
	const [highlightedId, setHighlightedId] = useState<string | null>(null);
	const [consumedDeepLink, setConsumedDeepLink] = useState<string | null>(null);

	// Load the list, then consume a deep link sequentially so a stale initial
	// list response cannot overwrite the deep link's read state or unread count.
	useEffect(() => {
		let cancelled = false;
		async function run() {
			setLoading(true);
			setError(null);
			try {
				const data = await fetchCheckins({
					limit: 100,
					kind: filter === "all" ? null : filter,
				});
				if (cancelled) return;
				let list = data.checkins;
				let unread = data.unreadCount;
				const cursor = data.nextCursor;
				if (deepLinkId && consumedDeepLink !== deepLinkId) {
					setConsumedDeepLink(deepLinkId);
					try {
						let checkin = await fetchCheckin(deepLinkId);
						if (cancelled) return;
						if (checkin.status === "unread") {
							checkin = await markCheckinRead(deepLinkId);
							if (cancelled) return;
							unread = Math.max(0, unread - 1);
							notifyCheckinsChanged();
						}
						list = mergeCheckins(list, [checkin]);
						setHighlightedId(checkin.id);
						window.setTimeout(() => {
							document
								.getElementById(`checkin-${checkin.id}`)
								?.scrollIntoView({ behavior: "smooth", block: "center" });
						}, 50);
					} catch {
						if (!cancelled) setError("Check-in not found");
					}
				}
				if (cancelled) return;
				setCheckins(sortCheckins(list));
				setUnreadCount(unread);
				setNextCursor(cursor);
			} catch (err) {
				if (!cancelled) {
					setError(err instanceof Error ? err.message : "Failed to load inbox");
				}
			} finally {
				if (!cancelled) setLoading(false);
			}
		}
		void run();
		return () => {
			cancelled = true;
		};
	}, [filter, deepLinkId, consumedDeepLink]);

	const handleLoadMore = useCallback(async () => {
		if (!nextCursor || loadingMore) return;
		setLoadingMore(true);
		try {
			const data = await fetchCheckins({
				limit: 100,
				before: nextCursor,
				kind: filter === "all" ? null : filter,
			});
			setCheckins((prev) => mergeCheckins(prev, data.checkins));
			setUnreadCount(data.unreadCount);
			setNextCursor(data.nextCursor);
		} catch (err) {
			console.error("Failed to load older check-ins:", err);
		} finally {
			setLoadingMore(false);
		}
	}, [filter, loadingMore, nextCursor]);

	const visible = useMemo(
		() => checkins.filter((c) => c.status !== "dismissed"),
		[checkins],
	);

	const grouped = useMemo(() => {
		const groups: Array<{ date: string; items: CoachCheckin[] }> = [];
		for (const checkin of visible) {
			const last = groups[groups.length - 1];
			if (last && last.date === checkin.localDate) {
				last.items.push(checkin);
			} else {
				groups.push({ date: checkin.localDate, items: [checkin] });
			}
		}
		return groups;
	}, [visible]);

	const handleRead = useCallback(
		async (id: string) => {
			const target = checkins.find((c) => c.id === id);
			if (!target || target.status !== "unread") return;
			try {
				const updated = await markCheckinRead(id);
				setCheckins((prev) => prev.map((c) => (c.id === id ? updated : c)));
				setUnreadCount((count) => Math.max(0, count - 1));
				notifyCheckinsChanged();
			} catch (err) {
				console.error("Failed to mark check-in read:", err);
			}
		},
		[checkins],
	);

	const handleDismiss = useCallback(
		async (id: string) => {
			const target = checkins.find((c) => c.id === id);
			try {
				const updated = await dismissCheckin(id);
				setCheckins((prev) => prev.map((c) => (c.id === id ? updated : c)));
				if (target?.status === "unread") {
					setUnreadCount((count) => Math.max(0, count - 1));
				}
				notifyCheckinsChanged();
			} catch (err) {
				console.error("Failed to dismiss check-in:", err);
			}
		},
		[checkins],
	);

	const handleReadAll = useCallback(async () => {
		try {
			await markAllCheckinsRead();
			setCheckins((prev) =>
				prev.map((c) => (c.status === "unread" ? { ...c, status: "read" } : c)),
			);
			setUnreadCount(0);
			notifyCheckinsChanged();
		} catch (err) {
			console.error("Failed to mark all read:", err);
		}
	}, []);

	return (
		<div className="flex-1 overflow-y-auto p-4 sm:p-6 lg:p-8 animate-[fadeIn_0.4s_ease-out]">
			<div className="mx-auto flex max-w-3xl flex-col gap-5">
				<div className="flex flex-wrap items-start justify-between gap-3">
					<div>
						<h2 className="text-2xl font-bold text-[#f3f4f6]">Inbox</h2>
						<p className="mt-1 text-sm text-[#9ca1ab]">
							Proactive coach check-ins from your rides, readiness and missed
							workouts.
						</p>
					</div>
					{unreadCount > 0 && (
						<button
							type="button"
							onClick={handleReadAll}
							className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border border-[rgba(255,255,255,0.10)] px-3 py-2 text-xs font-medium text-[#9ca1ab] transition-colors hover:border-[rgba(255,255,255,0.18)] hover:text-[#f3f4f6]"
						>
							<CheckCheck className="h-3.5 w-3.5" />
							Mark all read
						</button>
					)}
				</div>

				<div className="flex flex-wrap gap-1.5">
					{FILTERS.map((entry) => {
						const active = filter === entry.value;
						return (
							<button
								key={entry.value}
								type="button"
								onClick={() => setFilter(entry.value)}
								className={`cursor-pointer rounded-full border px-3 py-1.5 text-xs font-medium transition-colors ${
									active
										? "border-[#6aa6ff]/30 bg-[#6aa6ff]/20 text-[#b6d2ff]"
										: "border-[rgba(255,255,255,0.08)] bg-[#1c1e23]/70 text-[#9ca1ab] hover:border-[rgba(255,255,255,0.14)] hover:text-[#f3f4f6]"
								}`}
							>
								{entry.label}
							</button>
						);
					})}
				</div>

				{error && (
					<div className="rounded-xl border border-red-500/20 bg-red-500/10 px-4 py-3 text-sm text-red-400">
						{error}
					</div>
				)}

				{loading ? (
					<div className="flex items-center justify-center py-16 text-[#9ca1ab]">
						<Loader2 className="h-6 w-6 animate-spin text-[#6aa6ff]" />
					</div>
				) : grouped.length === 0 ? (
					<div className="flex flex-col items-center justify-center gap-3 rounded-2xl border border-dashed border-[rgba(255,255,255,0.10)] bg-[#1a1b20]/50 px-6 py-16 text-center">
						<InboxIcon className="h-10 w-10 text-[#6aa6ff]/30" />
						<p className="max-w-sm text-sm text-[#9ca1ab]">
							No check-ins yet. Enable the proactive coach in Settings to get
							short debriefs after planned rides, readiness guidance on training
							days and a nudge after a missed workout.
						</p>
					</div>
				) : (
					<div className="flex flex-col gap-6">
						{grouped.map((group) => (
							<section key={group.date}>
								<h3 className="mb-2 text-xs font-semibold uppercase tracking-[0.14em] text-[#6f747e]">
									{formatDay(group.date, {
										weekday: "long",
										month: "short",
										day: "numeric",
									})}
								</h3>
								<div className="flex flex-col gap-3">
									{group.items.map((checkin) => (
										<CheckinCard
											key={checkin.id}
											checkin={checkin}
											highlighted={highlightedId === checkin.id}
											onRead={handleRead}
											onDismiss={handleDismiss}
										/>
									))}
								</div>
							</section>
						))}
						{nextCursor && (
							<div className="flex justify-center">
								<button
									type="button"
									onClick={handleLoadMore}
									disabled={loadingMore}
									className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border border-[rgba(255,255,255,0.10)] px-3 py-2 text-xs font-medium text-[#9ca1ab] transition-colors hover:border-[rgba(255,255,255,0.18)] hover:text-[#f3f4f6] disabled:cursor-not-allowed disabled:opacity-50"
								>
									{loadingMore && (
										<Loader2 className="h-3.5 w-3.5 animate-spin" />
									)}
									Load older check-ins
								</button>
							</div>
						)}
					</div>
				)}
			</div>
		</div>
	);
}
