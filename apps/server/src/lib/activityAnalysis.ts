import type {
	ActivitySummary,
	Interval,
	LapMarker,
	StoredRecord,
	UIToolCall,
} from "@fit-analyzer/shared";
import { isSilentToolName } from "@fit-analyzer/shared";
import type { ModelMessage } from "@tanstack/ai";
import { db } from "../db.js";
import { fileAnalysisTrainingNotes } from "./analysisNoteFiling.js";
import {
	getCoachInstructionsSettings,
	getCoachModelSettings,
	getCoachVerbositySettings,
} from "./coachSettings.js";
import { buildCoachInstructionsGuidance } from "./coachInstructionsGuidance.js";
import { buildReplyShapeGuidance } from "./replyShapeGuidance.js";
import { getProviderConfig } from "./providerConfig.js";
import { applyRideMetrics, computeRideMetrics } from "./rideMetrics.js";
import { getToolDefinitions } from "./tools/registry.js";
import { createTrainerToolLoop } from "./trainerToolLoop.js";
import type { TrainerToolLoopOptions } from "./trainerToolLoop.js";
import {
	type LoopOutcome,
	withSettledResult,
} from "./trainerLoopAccumulator.js";
import { activityAnalysisRepo } from "./activityAnalysisRepo.js";
import type { AnalysisRunContext } from "./activityAnalysisQueue.js";
import { createAnalysisQueue } from "./activityAnalysisQueue.js";
import { isAnalysisDue } from "./analysisFreshness.js";
import { getTrainingTimezone } from "./trainingTimezone.js";
import { wallClockMinute } from "./wallClock.js";
import {
	cancelTrainerStream,
	startTrainerStreamProducer,
} from "./trainerStreamRegistry.js";

/**
 * The activity analysis: the coach's structured report on one ride.
 *
 * The server owns it end to end. An import puts the ride in line, the queue
 * starts the run when capacity allows, and the run persists its own report —
 * whether or not anyone is watching. A client that opens the ride while the
 * analysis is running attaches to the run's stream; one that opens it later
 * simply reads the stored report.
 */

const repo = activityAnalysisRepo;

const getActivityStmt = db.prepare(
	`SELECT summary, records, laps, intervals
    FROM activities WHERE id = ? AND user_id = ?`,
);

// Deciding whether an import deserves a report needs only the ride's date, not
// the summary and records the run will load a moment later.
const getActivityDateStmt = db.prepare(
	"SELECT date FROM activities WHERE id = ? AND user_id = ?",
);

const ANALYSIS_SYSTEM_PROMPT =
	"You are an expert endurance sports coach specialising in cycling. " +
	"Analyze the provided ride and produce a structured markdown report. " +
	"You have access to tools that can enrich the analysis: " +
	"use zone_analysis for power/heart-rate zone distribution, " +
	"power_curve for the rider's power-duration profile, " +
	"cardiac_drift for aerobic-decoupling trends, " +
	"training_load for recent training context, " +
	"and activity_lookup to compare with similar past rides. " +
	"For any activity-specific tool call, pass the exact activityId provided by the user. " +
	"Call the tools that are relevant to this ride, then base your report on their combined output. " +
	"Use exactly these sections in this order, each written as bullets:\n\n" +
	"## Overview\n" +
	"Duration, distance (if available) and the key metrics.\n\n" +
	"## Intensity Distribution\n" +
	"How power and heart rate were distributed across the ride, with time-in-zones and peak values where relevant.\n\n" +
	"## Key Efforts\n" +
	"The most notable intervals, climbs, sprints or sustained efforts, with durations and watts/HR where available.\n\n" +
	"## Highlights\n" +
	"What stands out positively: consistency, pacing, breakthroughs, strong finishes.\n\n" +
	"## Suggestions\n" +
	"Training suggestions including recovery and next-workout ideas.\n\n" +
	"Keep the report factual and encouraging. Use markdown formatting only.";

function formatRideContext(
	activityId: string,
	activity: {
		summary: ActivitySummary;
		records: StoredRecord[];
		laps: LapMarker[];
		intervals: Interval[];
	},
): string {
	const { summary, records, laps, intervals } = activity;
	const durationMin = Math.round(summary.totalTimerTime / 60);
	let text = `Activity ID: ${activityId}\n`;
	text += `Ride date: ${summary.date}\n`;
	text += `Duration: ${durationMin} minutes\n`;
	if (summary.totalDistanceKm != null)
		text += `Distance: ${summary.totalDistanceKm.toFixed(1)} km\n`;
	if (summary.avgPower != null)
		text += `Average power: ${summary.avgPower} W\n`;
	if (summary.normalizedPower != null)
		text += `Normalized power: ${summary.normalizedPower} W\n`;
	if (summary.maxPower != null) text += `Max power: ${summary.maxPower} W\n`;
	if (summary.avgHeartRate != null)
		text += `Average heart rate: ${summary.avgHeartRate} bpm\n`;
	if (summary.maxHeartRate != null)
		text += `Max heart rate: ${summary.maxHeartRate} bpm\n`;
	if (summary.avgCadence != null)
		text += `Average cadence: ${summary.avgCadence} rpm\n`;
	if (summary.totalWork != null)
		text += `Total work: ${summary.totalWork} kJ\n`;
	if (summary.peak1minPower != null)
		text += `Peak 1 min power: ${summary.peak1minPower} W\n`;
	if (summary.peak5minPower != null)
		text += `Peak 5 min power: ${summary.peak5minPower} W\n`;
	if (summary.peak20minPower != null)
		text += `Peak 20 min power: ${summary.peak20minPower} W\n`;

	text += `\nRecords: ${records.length} data points.\n`;

	if (laps.length > 0) {
		text += `\nLaps (${laps.length}):\n`;
		for (const [i, lap] of laps.entries()) {
			const lapMin = Math.round((lap.endSeconds - lap.startSeconds) / 60);
			text += `- Lap ${i + 1}: ${lapMin} min`;
			if (lap.avgPower != null) text += `, avg ${lap.avgPower} W`;
			if (lap.avgHeartRate != null) text += `, avg HR ${lap.avgHeartRate} bpm`;
			text += "\n";
		}
	}

	if (intervals.length > 0) {
		text += `\nDetected intervals (${intervals.length}):\n`;
		for (const [i, int] of intervals.entries()) {
			const intMin = Math.round(int.duration / 60);
			text += `- Interval ${i + 1}: ${intMin} min`;
			if (int.avgPower != null) text += `, avg ${int.avgPower} W`;
			if (int.normalizedPower != null) text += `, NP ${int.normalizedPower} W`;
			if (int.avgHeartRate != null) text += `, avg HR ${int.avgHeartRate} bpm`;
			text += "\n";
		}
	}

	return text;
}

type PreparedRun =
	| { ok: true; loop: TrainerToolLoopOptions }
	| { ok: false; error: string };

/** Everything the coach needs for one ride, before any model call is made. */
async function prepareRun(
	userId: string,
	activityId: string,
): Promise<PreparedRun> {
	const row = getActivityStmt.get(activityId, userId) as {
		summary: string;
		records: string;
		laps: string;
		intervals: string;
	} | null;
	if (!row) return { ok: false, error: "Activity not found" };

	const records = JSON.parse(row.records) as StoredRecord[];
	const activity = {
		summary: applyRideMetrics(
			JSON.parse(row.summary) as ActivitySummary,
			computeRideMetrics(records),
		),
		records,
		laps: JSON.parse(row.laps) as LapMarker[],
		intervals: JSON.parse(row.intervals || "[]") as Interval[],
	};

	const model = (await getCoachModelSettings(userId)).coachModel;
	const providerConfig = await getProviderConfig(model);
	if (!providerConfig.apiKey) {
		return {
			ok: false,
			error: `${providerConfig.apiKeyEnvName} is not configured`,
		};
	}
	const apiKey = providerConfig.apiKey;

	// The report keeps its own fixed sections, but shape and length still belong
	// to the athlete's Verbosity (ADR-0004), and their own instructions apply to
	// it too — one source of truth for both coach surfaces.
	const systemPrompt = [
		ANALYSIS_SYSTEM_PROMPT,
		buildReplyShapeGuidance(getCoachVerbositySettings(userId)),
		buildCoachInstructionsGuidance(getCoachInstructionsSettings(userId)),
	]
		.filter(Boolean)
		.join("\n\n");

	const messages: ModelMessage[] = [
		{
			role: "user",
			content: `Analyze this ride (activityId: ${activityId}).\n\n${formatRideContext(activityId, activity)}`,
		},
	];

	return {
		ok: true,
		loop: {
			baseUrl: providerConfig.baseUrl,
			apiKey,
			model,
			systemPrompt,
			messages,
			provider: providerConfig.provider,
			includeReasoning: providerConfig.includeReasoning,
			userId,
			// Filing happens in the hidden second call after the report, not in
			// the report's own tool loop (ADR-0009).
			tools: getToolDefinitions().filter((t) => !isSilentToolName(t.name)),
		},
	};
}

/** End a stream straight away with an error, for runs that never reach the coach. */
function emitRunError(streamId: string, userId: string, message: string): void {
	startTrainerStreamProducer(streamId, userId, undefined, async function* () {
		yield {
			type: "RUN_ERROR" as const,
			timestamp: Date.now(),
			error: { message },
		};
	});
}

/**
 * The provider can end a reply early and still call it finished. In a chat the
 * athlete keeps what they got, but half a report must not replace a whole one.
 */
async function* failWhenCutOff(
	stream: ReturnType<typeof createTrainerToolLoop>,
): ReturnType<typeof createTrainerToolLoop> {
	for await (const chunk of stream) {
		if (chunk.type === "RUN_FINISHED") {
			if (chunk.finishReason === "length") {
				throw new Error("The report was cut off at the model's length limit");
			}
			if (chunk.finishReason === "content_filter") {
				throw new Error(
					"The report was cut off by the provider's content filter",
				);
			}
		}
		yield chunk;
	}
}

/**
 * Produce one analysis and record its outcome. Settles in every case; the
 * stream's id is the same one a client attaches to.
 */
async function runAnalysis(
	userId: string,
	activityId: string,
	ctx: AnalysisRunContext,
): Promise<void> {
	const prepared = await prepareRun(userId, activityId);
	if (!prepared.ok) {
		if (ctx.isCurrent()) repo.markError(activityId, userId, prepared.error);
		emitRunError(ctx.streamId, userId, prepared.error);
		return;
	}

	await new Promise<void>((resolve) => {
		startTrainerStreamProducer(ctx.streamId, userId, undefined, (abortSignal) =>
			withSettledResult(
				failWhenCutOff(
					createTrainerToolLoop({ ...prepared.loop, abortSignal }),
				),
				(result, outcome) => {
					if (ctx.isCurrent()) {
						settle(userId, activityId, result.text, result.toolCalls, outcome);
					}
					resolve();
				},
			),
		);
	});
}

function settle(
	userId: string,
	activityId: string,
	text: string,
	toolCalls: UIToolCall[],
	outcome: LoopOutcome,
): void {
	if (outcome.type === "finished" && text.trim()) {
		const report = text.trim();
		repo.markDone(activityId, userId, report, toolCalls);
		// Hidden second call (ADR-0009): file durable notes only from a
		// completed report; never blocks or reaches the client.
		void fileAnalysisTrainingNotes(userId, activityId, report).catch((err) => {
			console.error(
				`[analyze] Training state filing failed for activity ${activityId}:`,
				err,
			);
		});
		return;
	}
	// A partial report is not a report. The previous one, if any, is kept.
	repo.markError(activityId, userId, failureMessage(outcome));
}

function failureMessage(outcome: LoopOutcome): string {
	switch (outcome.type) {
		case "finished":
			return "The coach produced no report";
		case "error":
			return outcome.message;
		case "aborted":
			return "Analysis was stopped before it finished";
	}
}

export const activityAnalysisQueue = createAnalysisQueue({
	repo,
	run: runAnalysis,
	cancel: cancelTrainerStream,
});

/**
 * The athlete's calendar date, "YYYY-MM-DD".
 *
 * Rides are dated in wall-clock local time, so "the last seven days" has to be
 * measured in their training timezone rather than UTC. Before a timezone is set,
 * UTC is the neutral stand-in the rest of the server already uses.
 */
function trainingToday(userId: string): string {
	const timezone = getTrainingTimezone(userId) ?? "UTC";
	return wallClockMinute(new Date(), timezone).slice(0, 10);
}

/**
 * Post-import side effect: put a freshly imported ride in line for the coach.
 *
 * Only a ride from the last week is analysed on import. A history backfill can
 * bring in years of rides at once, and nobody is waiting on a report from a
 * ride last spring; those rows stay idle and are analysed when the athlete
 * opens them, which has no window.
 */
export function queueActivityAnalysis(
	userId: string,
	activityId: string,
): void {
	const row = getActivityDateStmt.get(activityId, userId) as {
		date: string;
	} | null;
	if (!row || !isAnalysisDue(row.date, trainingToday(userId))) return;
	activityAnalysisQueue.enqueue(userId, activityId);
}

/**
 * Make sure an analysis is running for an activity and return the stream a
 * client can attach to. With `regenerate`, a run in flight is discarded and a
 * new one starts in its place.
 */
export function requestActivityAnalysis(
	userId: string,
	activityId: string,
	options: { regenerate?: boolean } = {},
): string {
	const { regenerate = false } = options;
	if (regenerate) return activityAnalysisQueue.restart(userId, activityId);
	return activityAnalysisQueue.start(userId, activityId);
}

/**
 * Startup: a run lives in memory, so nothing left "running" by a restart can
 * finish on its own. Put those rides back in line, then start the queue.
 */
export function startActivityAnalysisWorker(): void {
	const requeued = repo.requeueInterrupted();
	if (requeued > 0) {
		console.log(
			`[analysis-queue] Requeued ${requeued} interrupted analysis run(s)`,
		);
	}
	void activityAnalysisQueue.pump();
}
