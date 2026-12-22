import type {
	AnalysisStatus,
	CoachCheckin,
	Interval,
	ParsedActivity,
	ChartHighlight,
	UIToolCall,
} from "@fit-analyzer/shared";
import { ActivityChart } from "./ActivityChart";
import { ActivityAnalysis } from "./ActivityAnalysis";
import { StravaDescriptionCard } from "./StravaDescriptionCard";
import { CopyBox } from "./CopyBox";
import { IntervalList } from "./IntervalList";
import { RouteMap } from "./RouteMap";
import { StatsBar } from "./StatsBar";
import { AutoDetectIntervals } from "./AutoDetectIntervals";
import { SummaryCards } from "./SummaryCards";
import { InlineCheckinStrip } from "./InlineCheckinStrip";
import { fetchCheckins } from "../lib/api";
import { useEffect, useState } from "react";
import {
	getChartHighlights,
	subscribeChartHighlights,
} from "../lib/chartHighlightStore";

interface AnalysisViewProps {
	activity: ParsedActivity;
	activityId: string;
	analysis?: string | null;
	analysisToolCalls?: UIToolCall[];
	analysisStatus: AnalysisStatus;
	analysisError: string | null;
	isSendingToTrainer?: boolean;
	selectionRange: [number, number] | null;
	chartZoom: [number, number] | null;
	chartIntervalRanges: [number, number][];
	allIntervals: Interval[];
	customIntervals: [number, number][];
	savedIntervalMinutes: string;
	onSelectionChange: (range: [number, number] | null) => void;
	onIntervalClick: (startSeconds: number, endSeconds: number) => void;
	onIntervalsChange: (intervals: Interval[]) => void;
	onIntervalMinutesChange: (minutes: string) => void;
	onAddInterval: (startSeconds: number, endSeconds: number) => void;
	onRemoveCustomInterval: (index: number) => void;
	onSendAnalysisToTrainer?: (text: string, toolCalls?: UIToolCall[]) => void;
}

export function AnalysisView({
	activity,
	activityId,
	analysis,
	analysisToolCalls,
	analysisStatus,
	analysisError,
	isSendingToTrainer,
	selectionRange,
	chartZoom,
	chartIntervalRanges,
	allIntervals,
	customIntervals,
	savedIntervalMinutes,
	onSelectionChange,
	onIntervalClick,
	onIntervalsChange,
	onIntervalMinutesChange,
	onAddInterval,
	onRemoveCustomInterval,
	onSendAnalysisToTrainer,
}: AnalysisViewProps) {
	const [allHighlights, setAllHighlights] =
		useState<ChartHighlight[]>(getChartHighlights);
	const [debrief, setDebrief] = useState<CoachCheckin | null>(null);

	useEffect(() => {
		return subscribeChartHighlights(setAllHighlights);
	}, []);

	useEffect(() => {
		if (!activityId) {
			setDebrief(null);
			return;
		}
		let cancelled = false;
		setDebrief(null);
		fetchCheckins({ activityId, kind: "ride_debrief", limit: 1 })
			.then((data) => {
				if (!cancelled) {
					setDebrief(
						data.checkins.find((c) => c.status !== "dismissed") ?? null,
					);
				}
			})
			.catch(() => {
				/* inline strip is best-effort */
			});
		return () => {
			cancelled = true;
		};
	}, [activityId]);

	const chartHighlights = allHighlights.filter(
		(hl) => !hl.activityId || hl.activityId === activityId,
	);

	return (
		<div className="flex-1 flex flex-col overflow-y-auto pt-6 animate-[fadeIn_0.4s_ease-out]">
			<div className="px-6 mb-4">
				<h2 className="text-2xl font-bold text-[#f3f4f6]">
					Activity on {activity.summary.date}
				</h2>
				<p className="text-sm text-[#9ca1ab] mt-1">
					{activity.records.length.toLocaleString()} data points recorded
				</p>
			</div>

			{debrief && (
				<div className="px-6 mb-4">
					<InlineCheckinStrip checkin={debrief} />
				</div>
			)}

			<RouteMap records={activity.records} selectionRange={selectionRange} />

			<StatsBar records={activity.records} selectionRange={selectionRange} />

			<div className="hidden md:block">
				<ActivityChart
					records={activity.records}
					onSelectionChange={onSelectionChange}
					externalZoom={chartZoom}
					intervalRanges={chartIntervalRanges}
					onAddInterval={onAddInterval}
					chartHighlights={chartHighlights}
				/>
			</div>

			<SummaryCards summary={activity.summary} />

			<ActivityAnalysis
				// One panel per ride: it holds the analysis state the ride loaded with.
				key={activityId}
				activityId={activityId}
				initialAnalysis={analysis}
				initialToolCalls={analysisToolCalls}
				analysisStatus={analysisStatus}
				analysisError={analysisError}
				onSendToTrainer={onSendAnalysisToTrainer}
				isSendingToTrainer={isSendingToTrainer}
			/>

			<StravaDescriptionCard activityId={activityId} />

			<IntervalList
				records={activity.records}
				laps={activity.laps}
				onIntervalClick={onIntervalClick}
				onIntervalsChange={onIntervalsChange}
				onIntervalMinutesChange={onIntervalMinutesChange}
				customIntervals={customIntervals}
				onRemoveCustomInterval={onRemoveCustomInterval}
				initialIntervalMinutes={savedIntervalMinutes}
			/>

			<AutoDetectIntervals
				records={activity.records}
				onAddInterval={onAddInterval}
				customIntervals={customIntervals}
			/>

			<CopyBox summary={activity.summary} intervals={allIntervals} />
		</div>
	);
}
