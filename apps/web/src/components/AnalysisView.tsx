import type { ChartHighlight, UIToolCall } from "@fit-analyzer/shared";
import { AlertCircle } from "lucide-react";
import {
	lazy,
	Suspense,
	useCallback,
	useEffect,
	useMemo,
	useRef,
	useState,
} from "react";
import { useNavigate } from "react-router-dom";
import {
	appendAnalysisToThread,
	createThreadWithAnalysis,
	getMostRecentThread,
	updateIntervals,
	type ActivityDetail,
} from "../lib/api";
import {
	getChartHighlights,
	subscribeChartHighlights,
} from "../lib/chartHighlightStore";
import { createLatestSaver } from "../lib/latestSaver";
import { buildRideIntervals, type RideIntervals } from "../lib/stats";
import { useInlineCheckin } from "../hooks/useInlineCheckin";
import { useMediaQuery } from "../lib/useMediaQuery";
import { ActivityAnalysis } from "./ActivityAnalysis";
import { AutoDetectIntervals } from "./AutoDetectIntervals";
import { CopyBox } from "./CopyBox";
import { ErrorBoundary } from "./ErrorBoundary";
import { InlineCheckinStrip } from "./InlineCheckinStrip";
import { IntervalList } from "./IntervalList";
import { PageLoader } from "./PageLoader";
import { RouteMap } from "./RouteMap";
import { StatsBar } from "./StatsBar";
import { StravaDescriptionCard } from "./StravaDescriptionCard";
import { SummaryCards } from "./SummaryCards";

const ActivityChart = lazy(() =>
	import("./ActivityChart").then((m) => ({ default: m.ActivityChart })),
);

interface AnalysisViewProps {
	/** The loaded ride. Mount one view per ride: all state below belongs to it. */
	activity: ActivityDetail;
}

/**
 * The ride's interval length and custom intervals. Only the edit callbacks
 * save, and they save to the ride this view was mounted for.
 */
function useRideIntervals(activity: ActivityDetail) {
	const [intervals, setIntervals] = useState(() =>
		buildRideIntervals(
			activity,
			activity.intervalMinutes,
			activity.customRanges,
		),
	);
	const [saveError, setSaveError] = useState<string | null>(null);
	const current = useRef(intervals);
	const [save] = useState(() =>
		createLatestSaver(
			(next: RideIntervals) =>
				updateIntervals(
					activity.id,
					[...next.laps, ...next.custom],
					next.minutes,
					next.customRanges,
				),
			(error) => setSaveError(error?.message ?? null),
		),
	);

	const edit = useCallback(
		(change: Partial<Pick<RideIntervals, "minutes" | "customRanges">>) => {
			const next = buildRideIntervals(
				activity,
				change.minutes ?? current.current.minutes,
				change.customRanges ?? current.current.customRanges,
			);
			current.current = next;
			setIntervals(next);
			save(next);
		},
		[activity, save],
	);

	const setMinutes = useCallback(
		(minutes: string) => edit({ minutes }),
		[edit],
	);
	const addRanges = useCallback(
		(ranges: [number, number][]) =>
			edit({ customRanges: [...current.current.customRanges, ...ranges] }),
		[edit],
	);
	const removeCustom = useCallback(
		(index: number) =>
			edit({
				customRanges: current.current.customRanges.filter(
					(_, i) => i !== index,
				),
			}),
		[edit],
	);

	return { intervals, saveError, setMinutes, addRanges, removeCustom };
}

export function AnalysisView({ activity }: AnalysisViewProps) {
	const navigate = useNavigate();
	const { records, summary, laps, id: activityId } = activity;

	const [selectionRange, setSelectionRange] = useState<[number, number] | null>(
		null,
	);
	const [chartZoom, setChartZoom] = useState<[number, number] | null>(null);
	const { intervals, saveError, setMinutes, addRanges, removeCustom } =
		useRideIntervals(activity);

	const [sendingToTrainer, setSendingToTrainer] = useState(false);
	const [sendError, setSendError] = useState<string | null>(null);

	const debrief = useInlineCheckin({ activityId, kind: "ride_debrief" });

	const [allHighlights, setAllHighlights] =
		useState<ChartHighlight[]>(getChartHighlights);
	useEffect(() => subscribeChartHighlights(setAllHighlights), []);
	const chartHighlights = useMemo(
		() =>
			allHighlights.filter(
				(hl) => !hl.activityId || hl.activityId === activityId,
			),
		[allHighlights, activityId],
	);

	const allIntervals = useMemo(
		() => [...intervals.laps, ...intervals.custom],
		[intervals],
	);
	const chartIntervalRanges = useMemo(
		() =>
			allIntervals.map((i): [number, number] => [i.startSeconds, i.endSeconds]),
		[allIntervals],
	);

	// The chart is desktop-only, so phones never download it. Once shown it
	// stays mounted, which keeps its zoom when the window is resized.
	const isDesktop = useMediaQuery("(min-width: 48rem)");
	const chartWanted = useRef(isDesktop);
	if (isDesktop) chartWanted.current = true;

	const handleIntervalClick = useCallback(
		(startSeconds: number, endSeconds: number) =>
			setChartZoom([startSeconds, endSeconds]),
		[],
	);
	const handleAddInterval = useCallback(
		(startSeconds: number, endSeconds: number) =>
			addRanges([[startSeconds, endSeconds]]),
		[addRanges],
	);

	const handleSendToTrainer = async (
		text: string,
		toolCalls?: UIToolCall[],
	) => {
		if (!text.trim()) return;
		setSendingToTrainer(true);
		setSendError(null);
		try {
			const recent = await getMostRecentThread(activityId);
			if (recent) {
				await appendAnalysisToThread(recent.id, text, toolCalls);
				navigate(`/trainer/${recent.id}`);
			} else {
				const thread = await createThreadWithAnalysis(
					activityId,
					text,
					toolCalls,
					"Analysis follow-up",
				);
				navigate(`/trainer/${thread.id}`);
			}
		} catch (err) {
			console.error("Failed to send analysis to trainer:", err);
			setSendError("The analysis could not be sent to the coach. Try again.");
		} finally {
			setSendingToTrainer(false);
		}
	};

	return (
		<div className="flex-1 flex flex-col overflow-y-auto pt-6 animate-[fadeIn_0.4s_ease-out]">
			<div className="px-6 mb-4">
				<h2 className="text-2xl font-bold text-[#f3f4f6]">
					Activity on {summary.date}
				</h2>
				<p className="text-sm text-[#9ca1ab] mt-1">
					{records.length.toLocaleString()} data points recorded
				</p>
			</div>

			{debrief && (
				<div className="px-6 mb-4">
					<InlineCheckinStrip checkin={debrief} />
				</div>
			)}

			<RouteMap records={records} selectionRange={selectionRange} />

			<StatsBar records={records} selectionRange={selectionRange} />

			{chartWanted.current && (
				<div className="hidden md:block">
					<ErrorBoundary>
						<Suspense fallback={<PageLoader className="h-[506px]" />}>
							<ActivityChart
								records={records}
								onSelectionChange={setSelectionRange}
								externalZoom={chartZoom}
								intervalRanges={chartIntervalRanges}
								onAddInterval={handleAddInterval}
								chartHighlights={chartHighlights}
							/>
						</Suspense>
					</ErrorBoundary>
				</div>
			)}

			<SummaryCards summary={summary} />

			{sendError && <InlineError message={sendError} />}
			<ActivityAnalysis
				activityId={activityId}
				initialAnalysis={activity.analysis}
				initialToolCalls={activity.analysisToolCalls}
				analysisStatus={activity.analysisStatus}
				analysisError={activity.analysisError}
				onSendToTrainer={handleSendToTrainer}
				isSendingToTrainer={sendingToTrainer}
			/>

			<StravaDescriptionCard activityId={activityId} />

			{saveError && (
				<InlineError message={`Intervals were not saved: ${saveError}`} />
			)}
			<IntervalList
				lapCount={laps.length}
				intervals={intervals}
				onIntervalClick={handleIntervalClick}
				onMinutesChange={setMinutes}
				onRemoveCustomInterval={removeCustom}
			/>

			<AutoDetectIntervals
				records={records}
				onAddIntervals={addRanges}
				customIntervals={intervals.customRanges}
			/>

			<CopyBox summary={summary} intervals={allIntervals} />
		</div>
	);
}

function InlineError({ message }: { message: string }) {
	return (
		<div
			role="alert"
			className="mx-6 mb-4 flex items-center gap-3 rounded-xl border border-red-500/20 bg-red-500/10 px-4 py-3 text-sm font-medium text-red-400"
		>
			<AlertCircle className="h-4 w-4 shrink-0" />
			{message}
		</div>
	);
}
