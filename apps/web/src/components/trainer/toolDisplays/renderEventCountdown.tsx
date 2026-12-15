import type { ReactNode } from "react";

interface EventCountdownDisplay {
	eventName: string;
	eventDate: string;
	daysRemaining: number;
	weeksRemaining: number;
	phase: string;
	phaseDescription: string;
}

const PHASE_COLORS: Record<string, string> = {
	Base: "text-blue-400",
	Build: "text-amber-400",
	Peak: "text-orange-400",
	Taper: "text-emerald-400",
	"Race week": "text-red-400",
	"Race complete": "text-[#8f8e83]",
};

export function renderEventCountdown(display: unknown): ReactNode | null {
	if (typeof display !== "object" || display === null) return null;
	const d = display as EventCountdownDisplay;
	if (d.eventDate == null) return null;

	return (
		<div className="space-y-1.5">
			<div className="flex items-center gap-2 flex-wrap">
				<span className="text-[11px] font-medium text-[#d9f0a3]">
					{d.eventName}
				</span>
				<span className="text-[10px] text-[#8f8e83]">{d.eventDate}</span>
			</div>
			<div className="flex items-baseline gap-2">
				<span className="text-lg font-semibold text-[#f1f0ea]">
					{d.daysRemaining}
				</span>
				<span className="text-[11px] text-[#8f8e83]">days</span>
				<span className="text-[11px] text-[#8f8e83]">
					({d.weeksRemaining}w)
				</span>
			</div>
			<div>
				<span
					className={`text-[11px] font-semibold ${PHASE_COLORS[d.phase] ?? "text-[#d9f0a3]"}`}
				>
					{d.phase}
				</span>
				<span className="text-[10px] text-[#8f8e83]">
					{" "}
					· {d.phaseDescription}
				</span>
			</div>
		</div>
	);
}
