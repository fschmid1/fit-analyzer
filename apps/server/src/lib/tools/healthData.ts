import type { ToolDefinition } from "@fit-analyzer/shared";
import { toolError, type ToolHandler } from "./registry.js";
import { getAthleteProfile } from "../athleteProfile.js";
import {
	computeActivityStats,
	computeAllTimeEstimates,
} from "../athleteStats.js";
import { getOwBodySummary, getOwUserId } from "../owClient.js";
import { readCrossTrainingPrompt } from "../crossTrainingContext.js";
import {
	formatHealthContext,
	resolveActiveHealthContext,
} from "../athleteHealthContext.js";

const TRAINER_HEALTH_LOOKBACK_DAYS = 90;

function formatBodyComposition(
	body: Awaited<ReturnType<typeof getOwBodySummary>>,
): string {
	if (!body) return "";
	const parts: string[] = [];
	if (body.age != null) parts.push(`- Age: ${body.age}`);
	if (body.heightCm != null)
		parts.push(`- Height: ${body.heightCm.toFixed(1)} cm`);
	if (body.weightKg != null)
		parts.push(`- Weight: ${body.weightKg.toFixed(1)} kg`);
	if (body.bodyFatPercent != null)
		parts.push(`- Body Fat: ${body.bodyFatPercent.toFixed(1)}%`);
	if (body.muscleMassKg != null)
		parts.push(`- Muscle Mass: ${body.muscleMassKg.toFixed(1)} kg`);
	if (body.bmi != null) parts.push(`- BMI: ${body.bmi.toFixed(1)}`);
	if (body.bloodPressure)
		parts.push(
			`- Blood Pressure: ${body.bloodPressure.systolic}/${body.bloodPressure.diastolic} mmHg`,
		);

	if (parts.length === 0) return "";

	const source = body.source.device
		? `${body.source.provider} (${body.source.device})`
		: body.source.provider;
	return parts.join("\n");
}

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

import type { ActivityStats } from "@fit-analyzer/shared";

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
		"Retrieve the athlete's health and fitness context including wearable health metrics (resting HR, HRV, sleep, SpO2), body composition, user-provided profile (FTP, max HR, goals), recent training history, and cross-training sessions (gym, runs, swims) imported from intervals.icu. Call this when you need athlete context to personalize coaching advice.",
	parameters: {
		type: "object",
		properties: {},
		required: [],
	},
};

export const healthDataHandler: ToolHandler = async (_args, context) => {
	const userId = context.userId;

	try {
		const { context: healthCtx, sourceLabel } =
			await resolveActiveHealthContext(userId);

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

		if (healthCtx) {
			const healthText = formatHealthContext(healthCtx, sourceLabel);
			if (healthText) {
				sections.push("## Athlete Health Data");
				sections.push(
					"Use this data to contextualize training advice (fatigue, recovery, sleep). Fetched live from the athlete's wearables.",
				);
				sections.push(healthText);
			}
		}

		// Body composition is OW-only today
		if (getOwUserId(userId)) {
			try {
				const body = await getOwBodySummary(userId);
				const bodyText = formatBodyComposition(body);
				if (bodyText) {
					const source = body?.source.device
						? `${body.source.provider} (${body.source.device})`
						: (body?.source.provider ?? "OpenWearables");
					sections.push("## Athlete Body Composition");
					sections.push(
						`Use these baseline metrics when discussing training load, weight management, or aerobic capacity. Sourced from ${source}.`,
					);
					sections.push(bodyText);
				}
			} catch (err) {
				console.warn("[health_data] OW body summary fetch failed:", err);
			}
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
