import { Link } from "react-router-dom";
import { ArrowRight, BotMessageSquare } from "lucide-react";
import type { CoachCheckin } from "@fit-analyzer/shared";
import { CheckinBody } from "./CheckinBody";

/** Compact inline surfacing of a check-in (activity page / plan page). */
export function InlineCheckinStrip({ checkin }: { checkin: CoachCheckin }) {
	return (
		<div className="rounded-2xl border border-[#6aa6ff]/20 bg-[#1a1b20]/70 px-4 py-3">
			<div className="flex flex-wrap items-center gap-2">
				<span className="rounded-full border border-[#6aa6ff]/25 bg-[#6aa6ff]/10 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-[#b6d2ff]">
					Coach check-in
				</span>
				<h3 className="text-sm font-semibold text-[#f3f4f6]">
					{checkin.title}
				</h3>
			</div>
			<div className="mt-2">
				<CheckinBody
					body={checkin.body}
					toolCalls={checkin.toolCalls}
					className="text-sm"
				/>
			</div>
			<div className="mt-3 flex flex-wrap items-center gap-2">
				<Link
					to={`/trainer?fromCheckin=${encodeURIComponent(checkin.id)}`}
					className="inline-flex items-center gap-1.5 rounded-lg border border-[rgba(255,255,255,0.10)] px-2.5 py-1 text-xs font-medium text-[#9ca1ab] transition-colors hover:border-[rgba(255,255,255,0.18)] hover:text-[#f3f4f6]"
				>
					<BotMessageSquare className="h-3.5 w-3.5" />
					Discuss with coach
				</Link>
				<Link
					to={`/inbox?checkin=${encodeURIComponent(checkin.id)}`}
					className="inline-flex items-center gap-1 text-xs text-[#6aa6ff] hover:text-[#a3c6ff]"
				>
					Open in inbox
					<ArrowRight className="h-3.5 w-3.5" />
				</Link>
			</div>
		</div>
	);
}
