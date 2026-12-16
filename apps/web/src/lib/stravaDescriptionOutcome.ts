import type {
	StravaDescriptionActionResult,
	StravaDescriptionPublishResponse,
} from "@fit-analyzer/shared";

/** What the athlete reads after a publish or remove. */
export interface StravaDescriptionOutcome {
	tone: "success" | "error" | "info";
	message: string;
	/** The block differs from what we published; offer "replace anyway". */
	needsForce?: boolean;
	/** Strava cannot write for us; offer "reconnect". */
	needsReconnect?: boolean;
}

/**
 * One mapping from server outcome to athlete-facing copy, shared by the
 * activity card and the activity list so the two can never disagree.
 */
export function describeStravaDescriptionOutcome(
	result: StravaDescriptionPublishResponse,
): StravaDescriptionOutcome {
	const status: StravaDescriptionActionResult = result.status;
	switch (status) {
		case "published":
			return { tone: "success", message: "Strava description updated." };
		case "removed":
			return { tone: "success", message: "Block removed from Strava." };
		case "unchanged":
			return { tone: "info", message: "Strava already has this description." };
		case "athlete_edited":
			return {
				tone: "info",
				message:
					"You changed this block on Strava. Replace it with the generated version?",
				needsForce: true,
			};
		case "scope_missing":
			return {
				tone: "error",
				message: "Strava has not granted write access. Reconnect to continue.",
				needsReconnect: true,
			};
		case "not_connected":
			return {
				tone: "error",
				message: "Strava is not connected.",
				needsReconnect: true,
			};
		case "not_linked":
			return {
				tone: "error",
				message: "No matching Strava activity was found for this ride.",
			};
		case "not_found":
			return { tone: "error", message: "Strava no longer has this activity." };
		case "too_long":
			return {
				tone: "error",
				message: "The description would be too long for Strava.",
			};
		case "block_incomplete":
			return {
				tone: "error",
				message: "The managed block is malformed. Fix it on Strava first.",
			};
		case "error":
			return {
				tone: "error",
				message: result.error ?? "Strava rejected the update. Try again.",
			};
	}
}
