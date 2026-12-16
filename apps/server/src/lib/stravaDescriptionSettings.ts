import type { StravaDescriptionMode } from "@fit-analyzer/shared";
import { db } from "../db.js";

/**
 * The athlete's auto-publish mode for Strava ride descriptions.
 *
 * `off` (the default) never writes on its own; the activity page can still
 * publish manually. `compact` writes the workout headline, `detailed` adds the
 * metrics line.
 */

const MODES: readonly StravaDescriptionMode[] = ["off", "compact", "detailed"];

const getModeStmt = db.prepare<{ strava_auto_description: string }, [string]>(
	"SELECT strava_auto_description FROM user_settings WHERE user_id = ?",
);

const upsertModeStmt = db.prepare(
	`INSERT INTO user_settings (user_id, strava_auto_description)
	 VALUES (?, ?)
	 ON CONFLICT(user_id) DO UPDATE SET
	   strava_auto_description = excluded.strava_auto_description`,
);

export function isStravaDescriptionMode(
	value: unknown,
): value is StravaDescriptionMode {
	return (
		typeof value === "string" && MODES.includes(value as StravaDescriptionMode)
	);
}

export function getStravaAutoDescription(
	userId: string,
): StravaDescriptionMode {
	const row = getModeStmt.get(userId);
	const value = row?.strava_auto_description;
	return isStravaDescriptionMode(value) ? value : "off";
}

/** True when new rides should be described without the athlete asking. */
export function isStravaAutoDescriptionEnabled(userId: string): boolean {
	return getStravaAutoDescription(userId) !== "off";
}

export function updateStravaAutoDescription(
	userId: string,
	mode: StravaDescriptionMode,
): void {
	upsertModeStmt.run(userId, mode);
}
