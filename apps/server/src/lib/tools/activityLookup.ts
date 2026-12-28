import type { ToolDefinition } from "@fit-analyzer/shared";
import { toolError, type ToolHandler } from "./registry.js";
import { findActivityIdByDate, getActivityById } from "./activityUtils.js";

export const activityLookupDefinition: ToolDefinition = {
	name: "activity_lookup",
	description:
		"Fetch detailed data for a past activity by date (e.g. '2024-06-12') or activity ID. Returns power, heart rate, cadence, intervals, and peak powers. The date must be an absolute YYYY-MM-DD date.",
	parameters: {
		type: "object",
		properties: {
			date: {
				type: "string",
				description:
					"Activity date in YYYY-MM-DD format. Must be an absolute date — do not guess.",
			},
			activityId: {
				type: "string",
				description: "Activity ID",
			},
		},
		required: [],
	},
};

export const activityLookupHandler: ToolHandler = async (args, context) => {
	const userId = context.userId;
	const date = typeof args.date === "string" ? args.date.trim() : "";
	const activityId =
		typeof args.activityId === "string" ? args.activityId.trim() : "";

	if (!date && !activityId) {
		return toolError(
			"activity_lookup",
			"Provide at least one of `date` or `activityId`.",
		);
	}

	const id = activityId || findActivityIdByDate(userId, date);
	if (!id) {
		return toolError("activity_lookup", `No activity found for date ${date}.`);
	}
	const data = getActivityById(id, userId);
	if (!data) {
		return toolError("activity_lookup", `No activity found for id ${id}.`);
	}
	const s = data.summary;
	const lines: string[] = [];
	lines.push(`Activity ${data.id} (${data.date}):`);
	lines.push(
		`Duration: ${Math.round((s.totalTimerTime ?? 0) / 60)} min, Distance: ${
			s.totalDistanceKm != null ? `${s.totalDistanceKm} km` : "n/a"
		}`,
	);
	if (s.avgPower != null) lines.push(`Avg power: ${s.avgPower} W`);
	if (s.normalizedPower != null) lines.push(`NP: ${s.normalizedPower} W`);
	if (s.maxPower != null) lines.push(`Max power: ${s.maxPower} W`);
	if (s.avgHeartRate != null) lines.push(`Avg HR: ${s.avgHeartRate} bpm`);
	if (s.maxHeartRate != null) lines.push(`Max HR: ${s.maxHeartRate} bpm`);
	if (s.avgCadence != null) lines.push(`Avg cadence: ${s.avgCadence} rpm`);
	if (s.totalWork != null) lines.push(`Total work: ${s.totalWork} kJ`);

	const peaks = data.peakPowers;
	const peakLines: string[] = [];
	if (peaks.peak5s != null) peakLines.push(`5s: ${peaks.peak5s}W`);
	if (peaks.peak30s != null) peakLines.push(`30s: ${peaks.peak30s}W`);
	if (peaks.peak1min != null) peakLines.push(`1m: ${peaks.peak1min}W`);
	if (peaks.peak5min != null) peakLines.push(`5m: ${peaks.peak5min}W`);
	if (peaks.peak10min != null) peakLines.push(`10m: ${peaks.peak10min}W`);
	if (peaks.peak20min != null) peakLines.push(`20m: ${peaks.peak20min}W`);
	if (peaks.peak60min != null) peakLines.push(`60m: ${peaks.peak60min}W`);
	if (peakLines.length > 0) {
		lines.push(`Peak powers — ${peakLines.join(", ")}`);
	}

	if (data.intervals.length > 0) {
		lines.push(
			`Intervals: ${data.intervals
				.map(
					(i) =>
						`#${i.index} ${Math.round(i.duration)}s @ ${i.avgPower ?? "?"}W`,
				)
				.join("; ")}`,
		);
	}

	return {
		id: "",
		name: "activity_lookup",
		content: lines.join("\n"),
		display: {
			id: data.id,
			date: data.date,
			summary: data.summary,
			records: data.records,
			intervals: data.intervals,
			laps: data.laps,
			peakPowers: data.peakPowers,
		},
	};
};
