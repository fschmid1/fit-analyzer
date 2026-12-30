import type { ActivityStats, ToolDefinition } from "@fit-analyzer/shared";
import { toolError, type ToolHandler } from "./registry.js";
import { getAthleteProfile } from "../athleteProfile.js";
import {
	computeActivityStats,
	computeAllTimeEstimates,
} from "../athleteStats.js";
import { readCrossTrainingPrompt } from "../crossTrainingContext.js";
import { resolveActiveHealthContext } from "../athleteHealthContext.js";

const TRAINER_HEALTH_LOOKBACK_DAYS = 90;

function formatAthleteProfile(
	profile: Awaited<ReturnType<typeof getAthleteProfile>>,
): string {
	const parts: string[] = [];

	if (profile.ftp != null)
		parts.push(`- FTP: ${profile.ftp} W (user-provided)`);
	if (profile.maxHr != null) parts.push(`- Max HR: ${profile.maxHr} bpm`);
	if (profile.goalEventName || profile.goalEventDate) {
		const event = profile.goalEventName ?? "Goal event";
		const date = profile.goalEventDate ?? "no date set";
		parts.push(`- Goal Event: ${event} on ${date}`);
	}
	if (profile.goalDescription) parts.push(`- Goal: ${profile.goalDescription}`);
	if (profile.weeklyHours != null)
		parts.push(`- Available: ${profile.weeklyHours} hours/week`);
	if (profile.focusAreas.length > 0)
		parts.push(`- Focus: ${profile.focusAreas.join(", ")}`);

	if (parts.length === 0) return "";
	return parts.join("\n");
}

function formatTrainingHistory(
	stats: ActivityStats,
	estimatedFtp: number | null,
	estimatedVo2max: number | null,
): string {
	const parts: string[] = [];
	parts.push(
		`*Aggregated training data computed from ${stats.count} activities over the last ${TRAINER_HEALTH_LOOKBACK_DAYS} days.*`,
	);
	parts.push(
		`- Total Duration: ${stats.totalDurationFormatted} (${stats.totalDurationSeconds}s)`,
	);
	if (stats.totalDistanceKm != null)
		parts.push(`- Total Distance: ${stats.totalDistanceKm} km`);
	if (stats.avgPower != null)
		parts.push(`- Average Power: ${stats.avgPower} W`);
	if (stats.normalizedPower != null)
		parts.push(`- Normalized Power (avg): ${stats.normalizedPower} W`);
	if (stats.maxPower != null) parts.push(`- Max Power: ${stats.maxPower} W`);
	if (stats.peak1minPower != null)
		parts.push(`- Peak 1-min Power: ${stats.peak1minPower} W`);
	if (stats.peak5minPower != null)
		parts.push(`- Peak 5-min Power: ${stats.peak5minPower} W`);
	if (stats.avgHeartRate != null)
		parts.push(`- Average Heart Rate: ${stats.avgHeartRate} bpm`);
	if (stats.maxHeartRate != null)
		parts.push(`- Max Heart Rate (recorded): ${stats.maxHeartRate} bpm`);
	if (stats.avgCadence != null)
		parts.push(`- Average Cadence: ${stats.avgCadence} rpm`);
	if (stats.totalWork != null)
		parts.push(`- Total Work: ${stats.totalWork} kJ`);

	const estimates: string[] = [];
	if (estimatedFtp != null)
		estimates.push(
			`- Estimated FTP: ${estimatedFtp} W (best 20-min peak × 0.95)`,
		);
	if (estimatedVo2max != null)
		estimates.push(`- Estimated VO₂max: ${estimatedVo2max} ml/kg/min`);

	if (estimates.length > 0) {
		return `${parts.join("\n")}\n\n### Fitness Estimates\n${estimates.join("\n")}`;
	}
	return parts.join("\n");
}

function getLookbackDateRange(): { startDate: string; endDate: string } {
	const end = new Date();
	end.setDate(end.getDate() + 1);
	const start = new Date();
	start.setDate(start.getDate() - TRAINER_HEALTH_LOOKBACK_DAYS);
	const fmt = (d: Date) => d.toISOString().split("T")[0];
	return { startDate: fmt(start), endDate: fmt(end) };
}

export const healthDataDefinition: ToolDefinition = {
	name: "health_data",
	description:
		"Retrieve the athlete's health and fitness context including Apple Health metrics (resting HR, HRV, sleep, SpO2, weight), user-provided profile (FTP, max HR, goals), recent training history, and cross-training sessions (gym, runs, swims). Call this when you need athlete context to personalize coaching advice.",
	parameters: {
		type: "object",
		properties: {},
		required: [],
	},
};

export const healthDataHandler: ToolHandler = async (_args, context) => {
	const userId = context.userId;

	try {
		const resolved = resolveActiveHealthContext(userId);
		const healthCtx = resolved.context;

		const { startDate, endDate } = getLookbackDateRange();
		const activityStats = computeActivityStats(userId, startDate, endDate);
		const { estimatedFtp, estimatedVo2max } = computeAllTimeEstimates(
			userId,
			healthCtx,
		);

		const profile = getAthleteProfile(userId);

		const sections: string[] = [];

		const profileText = formatAthleteProfile(profile);
		if (profileText) {
			sections.push("## Athlete Profile");
			sections.push(
				"User-provided settings that override estimated values. Prefer these over estimates when they exist.",
			);
			sections.push(profileText);
		}

		if (resolved.formatted) {
			sections.push("## Athlete Health Data");
			sections.push(
				"Use this data to contextualize training advice (fatigue, recovery, sleep).",
			);
			sections.push(resolved.formatted);
		}

		const sessionText = readCrossTrainingPrompt(userId, startDate);
		if (sessionText) sections.push(sessionText.trim());

		if (activityStats.count > 0) {
			sections.push("## Recent Training History");
			sections.push(
				"Use this to gauge training load, fitness baseline, and intensity distribution.",
			);
			sections.push(
				formatTrainingHistory(activityStats, estimatedFtp, estimatedVo2max),
			);
		} else if (estimatedFtp != null || estimatedVo2max != null) {
			const estimates: string[] = [];
			if (estimatedFtp != null)
				estimates.push(`- Estimated FTP: ${estimatedFtp} W`);
			if (estimatedVo2max != null)
				estimates.push(`- Estimated VO₂max: ${estimatedVo2max} ml/kg/min`);
			if (estimates.length > 0) {
				sections.push("## Fitness Estimates");
				sections.push("Computed from the athlete's full training history.");
				sections.push(estimates.join("\n"));
			}
		}

		const content = sections.join("\n\n");
		if (!content.trim()) {
			return {
				id: "",
				name: "health_data",
				content: "No health or fitness data available for this athlete yet.",
				display: null,
			};
		}

		return {
			id: "",
			name: "health_data",
			content,
			display: {
				profile,
				health: healthCtx,
				activityStats,
				estimatedFtp,
				estimatedVo2max,
			},
		};
	} catch (error) {
		return toolError(
			"health_data",
			error instanceof Error ? error.message : "Failed to retrieve health data",
		);
	}
};
