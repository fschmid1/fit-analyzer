import type { ActivityRecord } from "@fit-analyzer/shared";
import { ChevronDown, Map as MapIcon } from "lucide-react";
import { lazy, Suspense, useMemo, useState } from "react";
import { routePoints } from "../lib/routePoints";
import { ErrorBoundary } from "./ErrorBoundary";
import { PageLoader } from "./PageLoader";

const RouteMapCanvas = lazy(() =>
	import("./RouteMapCanvas").then((m) => ({ default: m.RouteMapCanvas })),
);

interface RouteMapProps {
	records: ActivityRecord[];
	/** Inclusive range of record indices selected on the chart. */
	selectionRange: [number, number] | null;
}

export function RouteMap({ records, selectionRange }: RouteMapProps) {
	const [expanded, setExpanded] = useState(false);

	const points = useMemo(() => routePoints(records), [records]);
	const selectedPoints = useMemo(() => {
		if (!selectionRange) return null;
		const selected = routePoints(records, selectionRange);
		return selected.length >= 2 ? selected : null;
	}, [records, selectionRange]);

	if (points.length < 2) return null;

	return (
		<div className="mx-6 mb-4 rounded-xl border border-[rgba(255,255,255,0.08)] overflow-hidden shrink-0">
			<button
				type="button"
				aria-expanded={expanded}
				onClick={() => setExpanded((prev) => !prev)}
				className="w-full flex items-center justify-between px-4 py-3 bg-[#1c1e23] hover:bg-[#272a31] transition-colors"
			>
				<div className="flex items-center gap-2">
					<MapIcon size={16} stroke="#6aa6ff" />
					<span className="text-sm font-medium text-[#f3f4f6]">Route</span>
					<span className="text-xs text-[#9ca1ab]">
						{points.length.toLocaleString()} track points
					</span>
				</div>
				<ChevronDown
					size={18}
					className={`text-[#9ca1ab] transition-transform duration-200 ${expanded ? "rotate-180" : ""}`}
				/>
			</button>
			{expanded && (
				<div className="h-[800px] w-full relative">
					<ErrorBoundary>
						<Suspense fallback={<PageLoader className="h-full" />}>
							<RouteMapCanvas points={points} selectedPoints={selectedPoints} />
						</Suspense>
					</ErrorBoundary>
				</div>
			)}
		</div>
	);
}
