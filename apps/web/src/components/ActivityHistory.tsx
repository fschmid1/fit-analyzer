import { useState, useRef, useCallback } from "react";
import { createPortal } from "react-dom";
import { useDrag } from "@use-gesture/react";
import {
	Activity,
	Clock,
	Dumbbell,
	Flame,
	Footprints,
	Heart,
	Loader2,
	Route,
	Trash2,
	Waves,
	Zap,
} from "lucide-react";
import type {
	ActivityListItem,
	CrossTrainingSession,
} from "@fit-analyzer/shared";
import { AnimatedButton } from "./AnimatedButton";
import { StravaDescriptionButton } from "./StravaDescriptionButton";

interface ActivityHistoryProps {
	activities: ActivityListItem[];
	/** Completed non-ride sessions (gym, runs, swims) from intervals.icu. */
	sessions: CrossTrainingSession[];
	loading: boolean;
	onSelect: (id: string) => void;
	onDelete: (id: string) => void;
	onUploadNew: () => void;
}

function formatDuration(totalSeconds: number): string {
	const hours = Math.floor(totalSeconds / 3600);
	const minutes = Math.floor((totalSeconds % 3600) / 60);
	if (hours > 0) {
		return `${hours}h ${minutes}m`;
	}
	return `${minutes}m`;
}

function formatDate(dateStr: string): string {
	const date = new Date(`${dateStr}T00:00:00`);
	return date.toLocaleDateString("en-US", {
		weekday: "short",
		month: "short",
		day: "numeric",
		year: "numeric",
	});
}

const SPORT_LABELS: Record<string, string> = {
	WeightTraining: "Strength",
	Crossfit: "CrossFit",
	Run: "Run",
	Swim: "Swim",
	Rowing: "Row",
	Yoga: "Yoga",
	Walk: "Walk",
	Hike: "Hike",
	Workout: "Workout",
};

function sportLabel(sport: string): string {
	return SPORT_LABELS[sport] ?? sport;
}

const SPORT_COLORS: Record<string, string> = {
	WeightTraining: "#f59e0b",
	Crossfit: "#f59e0b",
	Run: "#22c55e",
	Walk: "#22c55e",
	Hike: "#22c55e",
	Swim: "#38bdf8",
	Rowing: "#38bdf8",
	Yoga: "#a3c6ff",
};

function sportColor(sport: string): string {
	return SPORT_COLORS[sport] ?? "#a3c6ff";
}

function SportIcon({ sport, color }: { sport: string; color: string }) {
	if (sport === "WeightTraining" || sport === "Crossfit")
		return <Dumbbell className="w-4 h-4" style={{ color }} />;
	if (sport === "Run" || sport === "Walk" || sport === "Hike")
		return <Footprints className="w-4 h-4" style={{ color }} />;
	if (sport === "Swim" || sport === "Rowing")
		return <Waves className="w-4 h-4" style={{ color }} />;
	return <Activity className="w-4 h-4" style={{ color }} />;
}

/** One imported non-ride session. Read-only: intervals.icu owns the data. */
function SessionRow({ session }: { session: CrossTrainingSession }) {
	const sport = sportLabel(session.sport);
	const color = sportColor(session.sport);
	// A generic name ("Weight Training") adds nothing over the sport label;
	// a real title ("Leg day") stays the headline.
	const showName =
		session.name.trim() !== "" &&
		session.name.toLowerCase() !== sport.toLowerCase() &&
		session.name.toLowerCase() !== session.sport.toLowerCase();
	const tags = session.tags ?? [];

	return (
		<div className="flex items-start gap-3 rounded-xl border border-[rgba(255,255,255,0.08)] bg-[#1c1e23]/70 p-3.5">
			<div
				className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-lg"
				style={{ backgroundColor: `${color}1f` }}
			>
				<SportIcon sport={session.sport} color={color} />
			</div>
			<div className="min-w-0 flex-1">
				<p className="truncate text-sm font-semibold text-[#f3f4f6]">
					{showName ? session.name : sport}
				</p>
				<p className="mt-0.5 text-xs text-[#9ca1ab]">
					{showName && (
						<>
							<span style={{ color }}>{sport}</span> ·{" "}
						</>
					)}
					{formatDate(session.date)}
					{session.startTime ? ` · ${session.startTime}` : ""}
				</p>
				<div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
					<span className="flex items-center gap-1 text-[#9ca1ab]">
						<Clock className="w-3 h-3" />
						{formatDuration(session.durationSeconds)}
					</span>
					{session.distanceKm != null && (
						<span className="flex items-center gap-1 text-[#22c55e]">
							<Route className="w-3 h-3" />
							{session.distanceKm} km
						</span>
					)}
					{session.avgHeartRate != null && (
						<span className="flex items-center gap-1 text-[#ef4444]">
							<Heart className="w-3 h-3" />
							{session.avgHeartRate} bpm
						</span>
					)}
					{session.trainingLoad != null && (
						<span className="flex items-center gap-1 text-[#f59e0b]">
							<Flame className="w-3 h-3" />
							{Math.round(session.trainingLoad)} load
						</span>
					)}
					{session.kgLifted != null && (
						<span className="flex items-center gap-1 text-[#b6d2ff]">
							<Dumbbell className="w-3 h-3" />
							{Math.round(session.kgLifted).toLocaleString("en-US")} kg
						</span>
					)}
				</div>
				{tags.length > 0 && (
					<div className="mt-1.5 flex flex-wrap gap-1">
						{tags.map((tag) => (
							<span
								key={tag}
								className="rounded-md border border-[rgba(255,255,255,0.09)] bg-[#6aa6ff]/10 px-1.5 py-0.5 text-[10px] text-[#b6d2ff]"
							>
								#{tag}
							</span>
						))}
					</div>
				)}
				{session.description && (
					<p
						className="mt-1.5 line-clamp-2 whitespace-pre-line text-xs text-[#9ca1ab]"
						title={session.description}
					>
						{session.description}
					</p>
				)}
			</div>
		</div>
	);
}

interface SwipeableRowProps {
	activity: ActivityListItem;
	isDeleting: boolean;
	onSelect: (id: string) => void;
	onRequestDelete: (id: string) => void;
}

function SwipeableRow({
	activity,
	isDeleting,
	onSelect,
	onRequestDelete,
}: SwipeableRowProps) {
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
					onRequestDelete(activity.id);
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
		<div className="relative overflow-hidden rounded-xl border border-[rgba(255,255,255,0.08)] bg-[#1c1e23]/70 group">
			{/* Red tint visible while swiping left */}
			<div className="absolute inset-y-0 right-0 w-20 bg-red-500/10" />

			{/* Swipeable foreground */}
			<div
				ref={swipeRef}
				style={{ touchAction: "pan-y" }}
				className="relative z-10 flex items-center gap-3 bg-[#1c1e23]"
			>
				<button
					type="button"
					onClick={() => onSelect(activity.id)}
					className="flex flex-1 items-center gap-4 p-4 text-left cursor-pointer"
				>
					<div className="flex-1 min-w-0">
						<div className="flex items-center gap-2">
							<p className="text-sm font-semibold text-[#f3f4f6] truncate">
								{formatDate(activity.summary.date)}
							</p>
							{activity.stravaActivityId && (
								<span title="Imported from Strava" className="shrink-0">
									<svg
										viewBox="0 0 24 24"
										className="w-3.5 h-3.5 fill-[#fc4c02]"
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
										className="w-3.5 h-3.5 fill-[#1ba9d5]"
										aria-hidden="true"
									>
										<title>Imported from Wahoo</title>
										<path d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm0 18c-4.41 0-8-3.59-8-8s3.59-8 8-8 8 3.59 8 8-3.59 8-8 8zm-3-11.5l-2 5.5-2-5.5h-2l3 7h2l3-7h-2zm8 0h-4v7h2v-2.5h2c1.1 0 2-.9 2-2v-.5c0-1.1-.9-2-2-2zm0 2.5h-2v-1h2v1z" />
									</svg>
								</span>
							)}
						</div>
						<div className="flex items-center gap-4 mt-1.5">
							<span className="flex items-center gap-1 text-xs text-[#9ca1ab]">
								<Clock className="w-3 h-3" />
								{formatDuration(activity.summary.totalTimerTime)}
							</span>

							{activity.summary.totalDistanceKm !== null && (
								<span className="flex items-center gap-1 text-xs text-[#22c55e]">
									<Route className="w-3 h-3" />
									{activity.summary.totalDistanceKm} km
								</span>
							)}

							{activity.summary.avgPower !== null && (
								<span className="flex items-center gap-1 text-xs text-[#6aa6ff]">
									<Zap className="w-3 h-3" />
									{activity.summary.avgPower}W avg
								</span>
							)}

							{activity.summary.normalizedPower !== null && (
								<span className="flex items-center gap-1 text-xs text-[#4f8ff7]">
									<Zap className="w-3 h-3" />
									{activity.summary.normalizedPower}W NP
								</span>
							)}

							{activity.summary.maxPower !== null && (
								<span className="text-xs text-[#6aa6ff]/70">
									{activity.summary.maxPower}W max
								</span>
							)}

							{activity.summary.avgHeartRate !== null && (
								<span className="flex items-center gap-1 text-xs text-[#ef4444]">
									<Heart className="w-3 h-3" />
									{activity.summary.avgHeartRate} bpm
								</span>
							)}
						</div>
					</div>
				</button>

				{/* Description shortcut — Strava-imported rides only */}
				{activity.stravaActivityId && (
					<div className="py-2 pl-1 sm:pl-2">
						<StravaDescriptionButton
							activityId={activity.id}
							initial={activity.stravaDescription}
						/>
					</div>
				)}

				{/* Desktop hover delete button */}
				<AnimatedButton
					onClick={() => onRequestDelete(activity.id)}
					aria-label={`Delete activity from ${formatDate(activity.summary.date)}`}
					className="mr-3 hidden shrink-0 rounded-lg p-2 text-[#9ca1ab] transition-opacity duration-200 hover:bg-red-500/10 hover:text-red-400 sm:flex sm:opacity-0 sm:group-hover:opacity-100"
				>
					{isDeleting ? (
						<Loader2 className="w-4 h-4 animate-spin" />
					) : (
						<Trash2 className="w-4 h-4" />
					)}
				</AnimatedButton>
			</div>
		</div>
	);
}

export function ActivityHistory({
	activities,
	sessions,
	loading,
	onSelect,
	onDelete,
	onUploadNew,
}: ActivityHistoryProps) {
	const [deletingId, setDeletingId] = useState<string | null>(null);
	const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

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

	const confirmDelete = useCallback(
		(id: string) => {
			setConfirmDeleteId(null);
			handleDelete(id);
		},
		[handleDelete],
	);

	if (loading) {
		return (
			<div className="flex-1 flex items-center justify-center">
				<Loader2 className="w-8 h-8 text-[#6aa6ff] animate-spin" />
			</div>
		);
	}

	if (activities.length === 0 && sessions.length === 0) {
		return (
			<div className="flex-1 flex flex-col items-center justify-center gap-6 p-8">
				<div className="text-center">
					<p className="text-lg font-semibold text-[#f3f4f6]">
						No activities yet
					</p>
					<p className="mt-1 text-sm text-[#9ca1ab]">
						Upload a .fit file to get started
					</p>
				</div>
				<AnimatedButton
					onClick={onUploadNew}
					className="px-6 py-3 text-sm font-medium text-[#0c111b] bg-[#6aa6ff] hover:bg-[#7fb3ff] rounded-xl transition-colors duration-200 cursor-pointer"
				>
					Upload FIT File
				</AnimatedButton>
			</div>
		);
	}

	return (
		<div className="flex-1 flex flex-col p-6 overflow-y-auto animate-[fadeIn_0.4s_ease-out]">
			<div className="flex items-center justify-between mb-6">
				<div>
					<h2 className="text-2xl font-bold text-[#f3f4f6]">
						Activity History
					</h2>
					<p className="text-sm text-[#9ca1ab] mt-1">
						{activities.length}{" "}
						{activities.length === 1 ? "activity" : "activities"} recorded
						{sessions.length > 0
							? ` · ${sessions.length} cross-training ${
									sessions.length === 1 ? "session" : "sessions"
								}`
							: ""}
					</p>
				</div>
				<AnimatedButton
					onClick={onUploadNew}
					className="px-4 py-2 text-sm font-medium text-[#0c111b] bg-[#6aa6ff] hover:bg-[#7fb3ff] rounded-xl transition-colors duration-200 cursor-pointer"
				>
					Upload New
				</AnimatedButton>
			</div>

			{activities.length === 0 ? (
				<p className="text-sm text-[#9ca1ab]">
					No rides yet. Upload a .fit file or connect intervals.icu in Settings.
				</p>
			) : (
				<div className="flex flex-col gap-3">
					{activities.map((activity) => (
						<SwipeableRow
							key={activity.id}
							activity={activity}
							isDeleting={deletingId === activity.id}
							onSelect={onSelect}
							onRequestDelete={setConfirmDeleteId}
						/>
					))}
				</div>
			)}

			{sessions.length > 0 && (
				<section className="mt-8">
					<div className="mb-3 flex items-baseline justify-between gap-3">
						<h3 className="text-sm font-semibold uppercase tracking-wide text-[#6aa6ff]">
							Cross-training
						</h3>
						<span className="text-[11px] text-[#8a8f99]">
							Gym, runs and more from intervals.icu
						</span>
					</div>
					<div className="flex flex-col gap-2">
						{sessions.map((session) => (
							<SessionRow key={session.id} session={session} />
						))}
					</div>
				</section>
			)}

			{confirmDeleteId &&
				createPortal(
					<div className="fixed inset-0 z-[90] flex items-center justify-center bg-black/60">
						<div className="w-72 rounded-lg bg-[#1c1e23] border border-[rgba(255,255,255,0.12)] shadow-xl shadow-black/40 p-4">
							<p className="text-sm text-[#b6d2ff] mb-4">
								Are you sure you want to delete this activity?
							</p>
							<div className="flex justify-end gap-2">
								<button
									type="button"
									onClick={() => setConfirmDeleteId(null)}
									className="px-3 py-1.5 text-xs text-[#9ca1ab] hover:text-[#b6d2ff] rounded-lg hover:bg-[#272a31] transition-colors cursor-pointer"
								>
									Cancel
								</button>
								<button
									type="button"
									onClick={() => confirmDelete(confirmDeleteId)}
									className="px-3 py-1.5 text-xs text-rose-400 bg-rose-500/10 hover:bg-rose-500/20 border border-rose-500/20 rounded-lg transition-colors cursor-pointer"
								>
									Delete
								</button>
							</div>
						</div>
					</div>,
					document.body,
				)}
		</div>
	);
}
