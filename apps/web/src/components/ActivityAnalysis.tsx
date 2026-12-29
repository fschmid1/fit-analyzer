import { useCallback, useEffect, useRef, useState } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import {
	ChevronDown,
	ChevronUp,
	RefreshCw,
	AlertCircle,
	BotMessageSquare,
} from "lucide-react";
import type {
	AnalysisStatus,
	ToolStreamChunk,
	UIToolCall,
} from "@fit-analyzer/shared";
import { addChartHighlight } from "../lib/chartHighlightStore";
import { mdComponents } from "../components/trainer/markdownComponents";
import { DotsLoader } from "../components/trainer/DotsLoader";
import { ToolCallCard } from "../components/trainer/ToolCallCard";
import { applyToolChunks } from "../components/trainer/trainerHelpers";
import { fetchActivity, streamActivityAnalysis } from "../lib/api";

interface ActivityAnalysisProps {
	activityId: string;
	initialAnalysis: string | null | undefined;
	initialToolCalls?: UIToolCall[];
	/** The analysis state the ride loaded with; the server owns what happens next. */
	analysisStatus: AnalysisStatus;
	analysisError: string | null;
	onSendToTrainer?: (text: string, toolCalls?: UIToolCall[]) => void;
	isSendingToTrainer?: boolean;
}

export function ActivityAnalysis({
	activityId,
	initialAnalysis,
	initialToolCalls,
	analysisStatus,
	analysisError,
	onSendToTrainer,
	isSendingToTrainer,
}: ActivityAnalysisProps) {
	const [expanded, setExpanded] = useState(true);
	const [analysis, setAnalysis] = useState(initialAnalysis ?? null);
	const [status, setStatus] = useState<AnalysisStatus>(analysisStatus);
	const [error, setError] = useState<string | null>(analysisError);
	const [streamingText, setStreamingText] = useState("");
	const [toolCalls, setToolCalls] = useState<UIToolCall[]>(
		initialToolCalls ?? [],
	);
	const abortRef = useRef<AbortController | null>(null);

	const applyToolChunk = useCallback((chunk: ToolStreamChunk) => {
		if (chunk.toolName === "highlight_chart" && chunk.display && !chunk.error) {
			const d = chunk.display as {
				activityId?: string;
				startSeconds: number;
				endSeconds: number;
				label?: string;
				color?: string;
			};
			if (
				typeof d.startSeconds === "number" &&
				typeof d.endSeconds === "number" &&
				d.startSeconds >= 0 &&
				d.endSeconds >= 0 &&
				d.endSeconds >= d.startSeconds
			) {
				addChartHighlight({
					activityId: d.activityId,
					startSeconds: d.startSeconds,
					endSeconds: d.endSeconds,
					label: d.label,
					color: d.color,
				});
			}
		}

		setToolCalls((prev) => applyToolChunks(prev, chunk));
	}, []);

	/**
	 * Watch the analysis until it ends. The run itself lives on the server:
	 * detaching here (leaving the page, reopening it) never interrupts it, and
	 * a later visit simply reads the stored report or reattaches.
	 */
	const watch = useCallback(
		(regenerate: boolean) => {
			abortRef.current?.abort();
			const controller = new AbortController();
			abortRef.current = controller;
			setStatus("running");
			setError(null);
			setStreamingText("");
			if (regenerate) setToolCalls([]);
			setExpanded(true);

			streamActivityAnalysis(
				activityId,
				{
					onText: (text) => setStreamingText(text),
					onToolChunk: applyToolChunk,
				},
				controller.signal,
				{ regenerate },
			)
				.then(async ({ text, end }) => {
					if (end === "stopped") {
						// What was written so far is no report. The server
						// knows what there is now: the previous one, none, or
						// a newer run that took this one's place.
						const stored = await fetchActivity(activityId, controller.signal);
						setAnalysis(stored.analysis);
						setToolCalls(stored.analysisToolCalls ?? []);
						setError(stored.analysisError);
						if (
							stored.analysisStatus === "queued" ||
							stored.analysisStatus === "running"
						) {
							watch(false);
						} else {
							setStatus(stored.analysisStatus);
						}
						return;
					}
					if (end === "lost") {
						// The run goes on without this page; reconnecting
						// attaches to it again, or picks up where a restart
						// put it back in line.
						setStatus("error");
						setError(
							"Lost the connection to the analysis. Retry to reconnect.",
						);
						return;
					}
					setAnalysis(text);
					setStatus("done");
				})
				.catch((err) => {
					// Detached on purpose: the run carries on without this page.
					if (controller.signal.aborted) return;
					setStatus("error");
					setError(err instanceof Error ? err.message : "Analysis failed");
				})
				.finally(() => {
					if (abortRef.current === controller) {
						abortRef.current = null;
					}
				});
		},
		[activityId, applyToolChunk],
	);

	// Decided once, when the ride loads: watching sets the status to
	// "running", and that must not re-run this effect and cancel the watch.
	const [shouldWatchOnLoad] = useState(
		() => status === "queued" || status === "running" || status === "idle",
	);

	// A ride that is waiting, being analysed, or never analysed has a run
	// to attach to or start. A failed one is not retried behind the
	// athlete's back; a finished one needs nothing.
	useEffect(() => {
		if (!shouldWatchOnLoad) return;
		watch(false);
		return () => abortRef.current?.abort();
	}, [shouldWatchOnLoad, watch]);

	const isBusy = status === "queued" || status === "running";

	const displayText = isBusy ? streamingText : analysis;

	return (
		<div className="mx-6 mb-6">
			<div className="relative bg-[#0c0d10] border border-[rgba(255,255,255,0.10)] rounded-2xl overflow-hidden">
				<button
					type="button"
					className="flex items-center justify-between px-4 py-3 w-full bg-[#1c1e23]/50 border-b border-[rgba(255,255,255,0.08)] cursor-pointer"
					onClick={() => setExpanded((prev) => !prev)}
				>
					<div className="flex items-center gap-2">
						<p className="text-xs font-medium text-[#9ca1ab] uppercase tracking-wider">
							Analysis
						</p>
						{isBusy && (
							<span className="relative flex h-2 w-2">
								<span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-[#6aa6ff] opacity-75" />
								<span className="relative inline-flex rounded-full h-2 w-2 bg-[#6aa6ff]" />
							</span>
						)}
					</div>
					<div className="flex items-center gap-1">
						{onSendToTrainer && (
							<button
								type="button"
								onClick={(e) => {
									e.stopPropagation();
									onSendToTrainer(analysis ?? "", toolCalls);
								}}
								disabled={isBusy || isSendingToTrainer || !analysis}
								className="flex items-center gap-1.5 px-3 py-1.5 mr-1 text-xs font-medium rounded-lg transition-[background-color,border-color,color] duration-200 cursor-pointer bg-[#6aa6ff]/10 text-[#6aa6ff] hover:bg-[#6aa6ff]/20 border border-[#6aa6ff]/20 hover:border-[#6aa6ff]/40 disabled:opacity-50 disabled:cursor-not-allowed"
								title="Send analysis to trainer"
								aria-label="Send analysis to trainer"
							>
								<BotMessageSquare className="w-3.5 h-3.5" />
								{isSendingToTrainer ? "Sending..." : "Send to Trainer"}
							</button>
						)}
						<button
							type="button"
							onClick={(e) => {
								e.stopPropagation();
								watch(true);
							}}
							disabled={isBusy}
							className="p-2 rounded-lg transition-colors text-[#6aa6ff] hover:bg-[#6aa6ff]/10 disabled:opacity-50 disabled:cursor-not-allowed"
							title="Regenerate analysis"
							aria-label="Regenerate analysis"
						>
							<RefreshCw
								className={`w-4 h-4 ${isBusy ? "animate-spin" : ""}`}
							/>
						</button>
						<button
							type="button"
							onClick={(e) => {
								e.stopPropagation();
								setExpanded((prev) => !prev);
							}}
							className="p-2 rounded-lg transition-colors text-[#9ca1ab] hover:text-[#f3f4f6] hover:bg-[#6aa6ff]/10"
							aria-label={expanded ? "Collapse analysis" : "Expand analysis"}
						>
							{expanded ? (
								<ChevronUp className="w-4 h-4" />
							) : (
								<ChevronDown className="w-4 h-4" />
							)}
						</button>
					</div>
				</button>

				{expanded && (
					<div className="p-4">
						{isBusy && !streamingText && (
							<div className="flex items-center gap-2 text-sm text-[#9ca1ab]">
								<span>Analyzing your ride</span>
								<DotsLoader />
							</div>
						)}

						{status === "error" && (
							<div className="rounded-lg bg-red-500/10 border border-red-500/20 p-3 mb-3">
								<div className="flex items-start gap-2 text-red-400 text-sm">
									<AlertCircle className="w-4 h-4 mt-0.5 shrink-0" />
									<div className="flex-1">
										<p className="font-medium">Analysis failed</p>
										{error && <p className="mt-0.5 opacity-90">{error}</p>}
									</div>
									<button
										type="button"
										onClick={() => watch(false)}
										className="shrink-0 px-3 py-1.5 text-xs font-medium rounded-lg bg-red-500/20 text-red-300 hover:bg-red-500/30 transition-colors"
									>
										Retry
									</button>
								</div>
							</div>
						)}

						{toolCalls.length > 0 && (
							<div className="flex flex-col gap-1.5 mb-3">
								{toolCalls.map((tc) => (
									<ToolCallCard key={tc.id} toolCall={tc} />
								))}
							</div>
						)}

						{displayText && (
							<div
								className={`text-sm leading-relaxed text-[#b6d2ff] ${isBusy ? "animate-pulse" : ""}`}
							>
								<ReactMarkdown
									remarkPlugins={[remarkGfm]}
									components={mdComponents}
								>
									{displayText}
								</ReactMarkdown>
							</div>
						)}
					</div>
				)}
			</div>
		</div>
	);
}
