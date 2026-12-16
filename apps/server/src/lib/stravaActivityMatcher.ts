import type { StravaActivityCandidate } from "@fit-analyzer/shared";

/**
 * Match a locally stored ride to its Strava activity.
 *
 * A ride does not have to be imported *from* Strava to exist there: the athlete
 * uploads from the head unit or MyWhoosh and the same ride arrives here as a FIT
 * upload, a Wahoo sync or an intervals.icu import. Strava still holds a copy we
 * can write a description to, so we look it up by start time, duration and
 * distance instead of requiring the local row to carry a Strava id.
 *
 * Start time is the discriminating signal: two rides of the same athlete rarely
 * start within minutes of each other. Duration and distance are the guards, so
 * a warm-up that happens to start at the same minute is not mistaken for the
 * ride.
 */

/** How far a Strava start time may differ from the local one. */
const START_TOLERANCE_MS = 5 * 60_000;

/**
 * Duration slack for a candidate: at least three minutes, or 5% of the ride for
 * long ones. A FIT file records moving time while Strava reports both moving and
 * elapsed time, and the two differ whenever the athlete stopped.
 */
function durationTolerance(durationSeconds: number): number {
	return Math.max(180, durationSeconds * 0.05);
}

/**
 * Distance slack: at least half a kilometre, or 5% of the ride. Both sides come
 * from the same recording, so anything beyond this is a different ride.
 */
function distanceTolerance(distanceKm: number): number {
	return Math.max(0.5, distanceKm * 0.05);
}

function startDeltaMs(
	startTime: string,
	candidate: StravaActivityCandidate,
): number {
	const start = Date.parse(startTime);
	const candidateStart = Date.parse(candidate.start_date ?? "");
	if (!Number.isFinite(start) || !Number.isFinite(candidateStart)) {
		return Number.POSITIVE_INFINITY;
	}
	return Math.abs(candidateStart - start);
}

function durationMatches(
	durationSeconds: number,
	candidate: StravaActivityCandidate,
): boolean {
	const tolerance = durationTolerance(durationSeconds);
	for (const seconds of [candidate.moving_time, candidate.elapsed_time]) {
		if (seconds == null) continue;
		if (Math.abs(seconds - durationSeconds) <= tolerance) return true;
	}
	return false;
}

function distanceMatches(
	distanceKm: number,
	candidate: StravaActivityCandidate,
): boolean {
	// A device that recorded no distance (a trainer session without a wheel
	// sensor) leaves nothing to compare; duration still guards the match.
	if (!Number.isFinite(distanceKm) || distanceKm <= 0) return true;
	if (candidate.distance == null) return true;
	return (
		Math.abs(candidate.distance / 1000 - distanceKm) <=
		distanceTolerance(distanceKm)
	);
}

/**
 * The Strava activity that is this ride, or null when it is not on Strava.
 *
 * `candidates` is the athlete's activity list for a window around the ride's
 * start; the closest match wins, so a second ride starting minutes later cannot
 * steal the first one's description.
 */
export function matchStravaActivity(
	local: {
		startTime: string | null;
		durationSeconds: number;
		distanceKm: number;
	},
	candidates: readonly StravaActivityCandidate[],
): StravaActivityCandidate | null {
	if (!local.startTime) return null;

	let best: StravaActivityCandidate | null = null;
	let bestDelta = Number.POSITIVE_INFINITY;

	for (const candidate of candidates) {
		if (candidate.id == null) continue;
		const delta = startDeltaMs(local.startTime, candidate);
		if (delta > START_TOLERANCE_MS) continue;
		if (!durationMatches(local.durationSeconds, candidate)) continue;
		if (!distanceMatches(local.distanceKm, candidate)) continue;
		if (delta < bestDelta) {
			best = candidate;
			bestDelta = delta;
		}
	}

	return best;
}
