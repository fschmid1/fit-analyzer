import type { ToolDefinition } from "@fit-analyzer/shared";
import { daysUntil, phaseFor } from "../trainingPhase.js";
import { todayInTrainingTimezone } from "../trainingToday.js";
import { toolError, type ToolHandler } from "./registry.js";

export const eventCountdownDefinition: ToolDefinition = {
	name: "event_countdown",
	description:
		"Calculate weeks until a target event and suggest the appropriate training phase (Base, Build, Peak, Taper, Race Week).",
	parameters: {
		type: "object",
		properties: {
			eventDate: {
				type: "string",
				description: "Event date in YYYY-MM-DD format",
			},
			eventName: {
				type: "string",
				description: "Optional event name for context",
			},
		},
		required: ["eventDate"],
	},
};

export const eventCountdownHandler: ToolHandler = async (args, context) => {
	try {
		const eventDate =
			typeof args.eventDate === "string" ? args.eventDate.trim() : "";
		const eventName =
			typeof args.eventName === "string" ? args.eventName.trim() : "";

		const daysRemaining = daysUntil(
			eventDate,
			todayInTrainingTimezone(context.userId),
		);
		if (daysRemaining == null) {
			return toolError(
				"event_countdown",
				"`eventDate` must be a valid date in YYYY-MM-DD format.",
			);
		}
		const weeksRemaining = Math.round((daysRemaining / 7) * 10) / 10;

		const phase = phaseFor(daysRemaining);
		const name = eventName || "Target event";

		const content = [
			`${name} on ${eventDate}:`,
			`- ${daysRemaining} day${daysRemaining === 1 ? "" : "s"} remaining (${weeksRemaining} weeks)`,
			`- Suggested phase: ${phase.name}`,
			`- Guidance: ${phase.description}`,
		].join("\n");

		return {
			id: "",
			name: "event_countdown",
			content,
			display: {
				eventName: name,
				eventDate,
				daysRemaining,
				weeksRemaining,
				phase: phase.name,
				phaseDescription: phase.description,
			},
		};
	} catch (error) {
		return toolError(
			"event_countdown",
			error instanceof Error ? error.message : "Event countdown failed",
		);
	}
};
