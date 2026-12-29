import type { ToolDefinition } from "@fit-analyzer/shared";
import { computeTrainingLoad } from "../trainingLoad.js";
import { toolError, type ToolHandler } from "./registry.js";

const DEFAULT_LOOKBACK_DAYS = 42;

export const trainingLoadDefinition: ToolDefinition = {
	name: "training_load",
	description:
		"Compute Training Stress Score (TSS), Chronic Training Load (CTL/fitness), Acute Training Load (ATL/fatigue), and Training Stress Balance (TSB/form) from recent activities, including the training load intervals.icu reports for cross-training sessions (strength, runs, swims).",
	parameters: {
		type: "object",
		properties: {
			days: {
				type: "number",
				description: "Number of days to look back from today (default 42).",
			},
		},
		required: [],
	},
};

export const trainingLoadHandler: ToolHandler = async (args, context) => {
	const userId = context.userId;
	try {
		const daysRaw =
			typeof args.days === "number" ? args.days : DEFAULT_LOOKBACK_DAYS;
		const days =
			Number.isFinite(daysRaw) && daysRaw > 0
				? Math.min(365, Math.floor(daysRaw))
				: DEFAULT_LOOKBACK_DAYS;

		const load = computeTrainingLoad(userId, days);
		const { ftp, current } = load;

		if (ftp == null && load.crossTrainingSessions === 0) {
			return toolError(
				"training_load",
				"Could not estimate FTP — the athlete has no power data yet. Ask them for their FTP before calculating training load.",
			);
		}

		const content = [
			...(ftp != null
				? [
						`${ftp.source === "profile" ? "FTP (athlete profile)" : "Estimated FTP"}: ${ftp.watts} W`,
					]
				: []),
			`Lookback: last ${days} days (${load.days.length} daily buckets)`,
			`Total TSS: ${load.totalTss}`,
			...(load.crossTrainingLoad > 0
				? [
						`Cross-training load included: ${load.crossTrainingLoad} from ${load.crossTrainingSessions} session(s)`,
					]
				: []),
			...(load.sessionsWithoutLoad > 0
				? [
						`Not included: ${load.sessionsWithoutLoad} cross-training session(s) without a reported load, so real fatigue may be higher`,
					]
				: []),
			`Current CTL (fitness): ${current.ctl}`,
			`Current ATL (fatigue): ${current.atl}`,
			`Current TSB (form): ${current.tsb} — ${current.form}`,
		].join("\n");

		return {
			id: "",
			name: "training_load",
			content,
			display: {
				ftp: ftp?.watts ?? null,
				days,
				totalTss: load.totalTss,
				crossTrainingLoad: load.crossTrainingLoad,
				crossTrainingSessions: load.crossTrainingSessions,
				dates: load.days.map((d) => d.date),
				tss: load.days.map((d) => d.tss),
				ctl: load.days.map((d) => d.ctl),
				atl: load.days.map((d) => d.atl),
				tsb: load.days.map((d) => d.tsb),
				current,
			},
		};
	} catch (error) {
		return toolError(
			"training_load",
			error instanceof Error ? error.message : "Training load analysis failed",
		);
	}
};
