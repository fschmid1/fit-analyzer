import { Link } from "react-router-dom";
import { Bike, CalendarX, HeartPulse, MessageSquare, X } from "lucide-react";
import type { CheckinKind, CoachCheckin } from "@fit-analyzer/shared";
import { CheckinBody } from "./CheckinBody";

const KIND_META: Record<
	CheckinKind,
	{ label: string; icon: typeof Bike; color: string }
> = {
	ride_debrief: { label: "Ride debrief", icon: Bike, color: "#6aa6ff" },
	readiness: { label: "Readiness", icon: HeartPulse, color: "#f472b6" },
	missed_workout: {
		label: "Missed session",
		icon: CalendarX,
		color: "#f59e0b",
	},
};

interface CheckinCardProps {
	checkin: CoachCheckin;
	highlighted?: boolean;
	onRead?: (id: string) => void;
	onDismiss?: (id: string) => void;
}

export function CheckinCard({
	checkin,
	highlighted,
	onRead,
	onDismiss,
}: CheckinCardProps) {
	const meta = KIND_META[checkin.kind];
	const Icon = meta.icon;
	const isUnread = checkin.status === "unread";

	return (
		<article
			id={`checkin-${checkin.id}`}
			className={`rounded-2xl border bg-[#1a1b20]/80 p-4 transition-colors ${
				highlighted
					? "border-[#6aa6ff]/50 ring-1 ring-[#6aa6ff]/30"
					: "border-[rgba(255,255,255,0.10)]"
			}`}
		>
			<header className="flex items-start gap-3">
				<span
					className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-xl"
					style={{ backgroundColor: `${meta.color}1f`, color: meta.color }}
				>
					<Icon className="h-4 w-4" />
				</span>
				<div className="min-w-0 flex-1">
					<div className="flex flex-wrap items-center gap-2">
						<h3 className="text-sm font-semibold text-[#f3f4f6]">
							{checkin.title}
						</h3>
						{isUnread && (
							<span
								className="h-2 w-2 rounded-full bg-[#6aa6ff]"
								aria-label="Unread"
							/>
						)}
					</div>
					<p className="mt-0.5 text-[11px] uppercase tracking-wider text-[#6f747e]">
						{meta.label}
					</p>
				</div>
				{onDismiss && (
					<button
						type="button"
						onClick={() => onDismiss(checkin.id)}
						title="Dismiss"
						aria-label="Dismiss check-in"
						className="flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-lg text-[#6f747e] transition-colors hover:bg-white/[0.05] hover:text-[#f3f4f6]"
					>
						<X className="h-4 w-4" />
					</button>
				)}
			</header>

			<div className="mt-3">
				<CheckinBody body={checkin.body} toolCalls={checkin.toolCalls} />
			</div>

			<footer className="mt-4 flex flex-wrap items-center gap-2 border-t border-[rgba(255,255,255,0.07)] pt-3">
				{checkin.action && (
					<Link
						to={checkin.action.to}
						onClick={() => onRead?.(checkin.id)}
						className="inline-flex items-center gap-1.5 rounded-lg border border-[#6aa6ff]/25 bg-[#6aa6ff]/10 px-3 py-1.5 text-xs font-medium text-[#b6d2ff] transition-colors hover:border-[#6aa6ff]/40 hover:bg-[#6aa6ff]/20"
					>
						{checkin.action.label}
					</Link>
				)}
				<Link
					to={`/trainer?fromCheckin=${encodeURIComponent(checkin.id)}`}
					onClick={() => onRead?.(checkin.id)}
					className="inline-flex items-center gap-1.5 rounded-lg border border-[rgba(255,255,255,0.10)] px-3 py-1.5 text-xs font-medium text-[#9ca1ab] transition-colors hover:border-[rgba(255,255,255,0.18)] hover:text-[#f3f4f6]"
				>
					<MessageSquare className="h-3.5 w-3.5" />
					Discuss with coach
				</Link>
				{isUnread && onRead && (
					<button
						type="button"
						onClick={() => onRead(checkin.id)}
						className="ml-auto cursor-pointer text-xs text-[#6f747e] transition-colors hover:text-[#b6d2ff]"
					>
						Mark read
					</button>
				)}
			</footer>
		</article>
	);
}
