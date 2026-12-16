import type { StravaActivityCandidate } from "@fit-analyzer/shared";
import { RIDE_TYPES } from "./stravaImportAdapter.js";

/**
 * Match a locally stored ride to its Strava activity.
 *
 * A ride does not have to be imported *from* Strava to exist there: the athlete
 * uploads from a head unit or MyWhoosh and the same ride arrives here as a FIT
 * upload, a Wahoo sync or an intervals.icu import. Strava still holds a copy we
 * can write a description to, so we look it up.
 *
 * The start instant is the identity of a ride. Both sides come from the same
 * recording, so Strava's `start_date` and our first record differ by seconds at
 * most. A minute of slack absorbs rounding; anything wider risks labelling a
 * ride that merely happened around the same time, and a description on the
 * wrong ride is worse than no description at all. Duration and distance are
 * deliberately not used: they are what made a neighbouring ride match.
 */

/**
 * How far a Strava start time may differ from the local one. Shared with the
 * publisher, which drops a stored link that falls outside it.
 */
export const START_TOLERANCE_MS = 60_000;

/**
 * True for a Strava activity type we can call this ride. The local store holds
 * rides only, so a run or swim that started at the same minute must not match.
 * An unknown type is accepted rather than rejecting every candidate.
 */
function isRide(candidate: StravaActivityCandidate): boolean {
	const types = [candidate.type, candidate.sport_type].filter(
		(value): value is string => typeof value === "string" && value.length > 0,
	);
	if (types.length === 0) return true;
	return types.some((type) => RIDE_TYPES.has(type));
}

/**
 * The Strava activity that is this ride, or null when it is not on Strava.
 *
 * `candidates` is the athlete's activity list for a window around the ride's
 * start; the closest start wins, so a duplicate upload of the same ride cannot
 * steal the original's description.
 */
export function matchStravaActivity(
	local: { startTime: string | null },
	candidates: readonly StravaActivityCandidate[],
): StravaActivityCandidate | null {
	if (!local.startTime) return null;
	const start = Date.parse(local.startTime);
	if (!Number.isFinite(start)) return null;

	let best: StravaActivityCandidate | null = null;
	let bestDelta = Number.POSITIVE_INFINITY;

	for (const candidate of candidates) {
		if (candidate.id == null) continue;
		if (!isRide(candidate)) continue;

		const candidateStart = Date.parse(candidate.start_date ?? "");
		if (!Number.isFinite(candidateStart)) continue;

		const delta = Math.abs(candidateStart - start);
		if (delta > START_TOLERANCE_MS) continue;
		if (delta < bestDelta) {
			best = candidate;
			bestDelta = delta;
		}
	}

	return best;
}
