import { getTrainingTimezone } from "./trainingTimezone.js";
import { localDateInTimezone } from "./wallClock.js";

/**
 * Today's date (YYYY-MM-DD) in the athlete's training timezone. Falls back to
 * UTC when the athlete has no timezone configured or the stored zone is invalid.
 */
export function todayInTrainingTimezone(
	userId: string,
	now = new Date(),
	timezoneForUser: (userId: string) => string | null = getTrainingTimezone,
): string {
	return localDateInTimezone(now, timezoneForUser(userId));
}
