import { db } from "../../db.js";
import type { ToolDefinition } from "@fit-analyzer/shared";
import {
	PEAK_POWER_SECONDS,
	rideMetricsRepo,
	type PeakPowerKey,
	type RideMetricsRow,
} from "../rideMetrics.js";
import { toolError, type ToolHandler } from "./registry.js";

type ActivityRow = RideMetricsRow & { date: string };

const mostRecentStmt = db.prepare<ActivityRow, [string]>(
	`SELECT id, date, ride_metrics FROM activities
     WHERE user_id = ?
     ORDER BY date DESC, created_at DESC
     LIMIT 1`,
);

const getByIdStmt = db.prepare<ActivityRow, [string, string]>(
	`SELECT id, date, ride_metrics FROM activities
     WHERE id = ? AND user_id = ?`,
);

const allMetricsStmt = db.prepare<RideMetricsRow, [string]>(
	"SELECT id, ride_metrics FROM activities WHERE user_id = ?",
);

const DURATIONS = Object.entries(PEAK_POWER_SECONDS) as [
	PeakPowerKey,
	number,
][];

export const powerCurveDefinition: ToolDefinition = {
	name: "power_curve",
	description:
		"Compare the power-duration curve of a specific activity against the athlete's all-time bests. Identifies strengths and weaknesses across different durations.",
	parameters: {
		type: "object",
		properties: {
			activityId: {
				type: "string",
				description: "Activity ID (defaults to most recent)",
			},
		},
		required: [],
	},
};

export const powerCurveHandler: ToolHandler = async (args, context) => {
	const userId = context.userId;
	try {
		const activityId =
			typeof args.activityId === "string" ? args.activityId.trim() : "";
		let row: ActivityRow | null;

		if (activityId) {
			row = getByIdStmt.get(activityId, userId);
			if (!row) {
				return toolError(
					"power_curve",
					`No activity found for id ${activityId}.`,
				);
			}
		} else {
			row = mostRecentStmt.get(userId);
			if (!row) {
				return toolError("power_curve", "No activities found for this user.");
			}
		}

		const current = rideMetricsRepo.forRow(row).peakPowers;
		const allTimePeaks = allMetricsStmt
			.all(userId)
			.map((r) => rideMetricsRepo.forRow(r).peakPowers);

		const durations = DURATIONS.map(([key, seconds]) => {
			const currentVal = current?.[key] ?? null;
			const best = Math.max(0, ...allTimePeaks.map((p) => p?.[key] ?? 0));
			const bestVal = best > 0 ? best : null;
			const percent =
				currentVal != null && bestVal != null
					? Math.round((currentVal / bestVal) * 100)
					: null;
			return {
				seconds,
				current: currentVal,
				allTimeBest: bestVal,
				percentOfBest: percent,
			};
		});

		const lines = [
			`Power curve for activity ${row.id} (${row.date}) vs all-time bests:`,
			...durations.map(
				(d) =>
					`- ${d.seconds}s: ${d.current ?? "n/a"} W${
						d.allTimeBest != null
							? ` (best ${d.allTimeBest} W, ${d.percentOfBest ?? "?"}%)`
							: ""
					}`,
			),
		];

		return {
			id: "",
			name: "power_curve",
			content: lines.join("\n"),
			display: {
				activityId: row.id,
				activityDate: row.date,
				durations,
			},
		};
	} catch (error) {
		return toolError(
			"power_curve",
			error instanceof Error ? error.message : "Power curve analysis failed",
		);
	}
};
