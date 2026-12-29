import { addDays } from "@fit-analyzer/shared";
import { crossTrainingSessionRepo } from "./crossTrainingSessionRepo.js";
import { healthHistoryRepo } from "./healthHistory.js";
import { isIntervalsIcuConnected } from "./planTargets.js";
import { wallClockToInstant } from "./wallClock.js";

/**
 * Whether the absence of a Cross-training session means that the athlete did
 * not train. Without a source that reports sessions it means nothing.
 */

/**
 * The iOS app reports workouts for this athlete. An upload alone does not prove
 * it: Apple Health does not say when reading workouts is not allowed.
 */
function appReportsWorkouts(userId: string): boolean {
	return crossTrainingSessionRepo.hasAnyFrom(userId, "apple-health");
}

/** Whether anything reports this athlete's sessions. */
export function hasSessionSource(userId: string): boolean {
	return isIntervalsIcuConnected(userId) || appReportsWorkouts(userId);
}

/**
 * Whether the sessions of `date` are known. The phone uploads when it can, so
 * with it alone the day counts only once an upload came after its end.
 */
export function areSessionsKnown(
	userId: string,
	date: string,
	timezone: string,
): boolean {
	if (isIntervalsIcuConnected(userId)) return true;
	if (!appReportsWorkouts(userId)) return false;
	const lastSyncAt = healthHistoryRepo.lastSyncAt(userId);
	const dayEnd = wallClockToInstant(`${addDays(date, 1)}T00:00`, timezone);
	return (
		lastSyncAt != null &&
		dayEnd != null &&
		Date.parse(lastSyncAt) >= dayEnd.getTime()
	);
}
