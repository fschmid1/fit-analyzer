import type { TrainingPlanResponse } from "@fit-analyzer/shared";
import { getConnectedPlanTargets, primaryPlanTarget } from "./planTargets.js";
import { getTrainingTimezone } from "./trainingTimezone.js";
import { readTrainingPlan } from "./trainingPlan.js";

export type ProactivePlanRead =
	| { ok: true; plan: TrainingPlanResponse }
	| {
			ok: false;
			reason: "no_target" | "no_timezone" | "provider_error";
			error?: string;
	  };

/**
 * Read the plan for a proactive path: explicit date window and
 * includeStarted:true so a workout that has already started is still found.
 * Never uses the default forward projection, which drops started workouts.
 */
export async function readProactivePlan(
	userId: string,
	oldest: string,
	newest: string,
): Promise<ProactivePlanRead> {
	const targets = getConnectedPlanTargets(userId);
	if (!primaryPlanTarget(targets)) {
		return { ok: false, reason: "no_target" };
	}
	const timezone = getTrainingTimezone(userId);
	if (!timezone) {
		return { ok: false, reason: "no_timezone" };
	}
	try {
		const plan = await readTrainingPlan(userId, {
			includeStarted: true,
			window: { oldest, newest },
		});
		if (!plan.connected) return { ok: false, reason: "no_target" };
		return { ok: true, plan };
	} catch (error) {
		return {
			ok: false,
			reason: "provider_error",
			error: error instanceof Error ? error.message : String(error),
		};
	}
}
