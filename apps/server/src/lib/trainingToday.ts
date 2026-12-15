import { getTrainingTimezone } from "./trainingTimezone.js";
import { wallClockMinute } from "./wallClock.js";

/**
 * Today's date (YYYY-MM-DD) in the athlete's training timezone. Falls back to
 * UTC when the athlete has no timezone configured or the stored zone is invalid.
 */
export function todayInTrainingTimezone(
	userId: string,
	now = new Date(),
	timezoneForUser: (userId: string) => string | null = getTrainingTimezone,
): string {
	const timezone = timezoneForUser(userId);
	if (timezone) {
		try {
			return wallClockMinute(now, timezone).slice(0, 10);
		} catch {
			/* fall through to UTC */
		}
	}
	return now.toISOString().slice(0, 10);
}
