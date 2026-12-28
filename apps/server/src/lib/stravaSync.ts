import { db } from "../db.js";
import { importActivity } from "./activityImporter.js";
import { isActivityDeleted } from "./activityTombstones.js";
import { isTransientProviderError } from "./providerErrors.js";
import {
	StravaApiError,
	isRideActivity,
	stravaActivityToPayload,
	stravaGet,
	type StravaActivity,
} from "./stravaImportAdapter.js";

const PAGE_SIZE = 100;

/**
 * Fetch one Strava activity and store it. Null when nothing changed: it is not
 * a ride, is stored already, or was deleted here by the athlete.
 */
export async function importStravaRide(
	userId: string,
	stravaActivityId: number,
	accessToken: string,
): Promise<"imported" | "updated" | null> {
	if (isActivityDeleted(db, "strava", String(stravaActivityId), userId)) {
		return null;
	}
	const result = await stravaActivityToPayload(
		userId,
		stravaActivityId,
		accessToken,
	);
	if ("skipped" in result) return null;
	const { status } = await importActivity(db, result.payload);
	return status === "skipped" ? null : status;
}

export interface StravaSyncResult {
	imported: number;
	updated: number;
	/** Rides, or later pages of rides, that could not be fetched or stored. */
	failed: number;
	/** Strava's rate limit stopped the sync early. */
	rateLimited: boolean;
}

/**
 * Import every ride since `after` (unix seconds; undefined for all time).
 * Throws only when the first page cannot be listed; later failures come back
 * as partial progress, and a 429 stops the sync instead of burning the quota.
 */
export async function syncStravaRides(
	userId: string,
	accessToken: string,
	after: number | undefined,
	importRide: typeof importStravaRide = importStravaRide,
): Promise<StravaSyncResult> {
	const result: StravaSyncResult = {
		imported: 0,
		updated: 0,
		failed: 0,
		rateLimited: false,
	};

	for (let page = 1; ; page++) {
		const res = await stravaGet(
			`/athlete/activities?per_page=${PAGE_SIZE}&page=${page}${after != null ? `&after=${after}` : ""}`,
			accessToken,
		);
		if (!res.ok) {
			if (page === 1) throw new StravaApiError(res.status, "activity list");
			console.warn(`[strava] API error on page ${page}: ${res.status}`);
			result.failed++;
			result.rateLimited = res.status === 429;
			return result;
		}

		const activities = (await res.json()) as StravaActivity[];
		for (const activity of activities.filter(isRideActivity)) {
			try {
				const status = await importRide(userId, activity.id, accessToken);
				if (status) result[status]++;
			} catch (err) {
				console.error(
					`[strava] Failed to import activity ${activity.id}:`,
					err,
				);
				result.failed++;
				if (err instanceof StravaApiError && err.status === 429) {
					result.rateLimited = true;
					return result;
				}
			}
		}
		if (activities.length < PAGE_SIZE) return result;
	}
}

const RETRY_DELAYS_MS = [60_000, 5 * 60_000, 15 * 60_000];

/**
 * Import the ride a webhook announced. Strava sends the event once, so a rate
 * limit, outage or network failure, also while refreshing the token, is
 * retried here; giving up would lose the ride silently.
 */
export async function importStravaRideWithRetry(
	importOnce: () => Promise<"imported" | "updated" | null>,
	sleep: (ms: number) => Promise<void> = Bun.sleep,
): Promise<"imported" | "updated" | null> {
	for (const delayMs of RETRY_DELAYS_MS) {
		try {
			return await importOnce();
		} catch (err) {
			if (!isTransientProviderError(err)) throw err;
			console.warn(
				`[strava] ${(err as Error).message}; retrying in ${delayMs / 1000}s`,
			);
			await sleep(delayMs);
		}
	}
	return importOnce();
}
