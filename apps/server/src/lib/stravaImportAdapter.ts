import { ProviderHttpError, overNetwork } from "./providerErrors.js";
import type {
	ActivitySummary,
	LapMarker,
	StoredRecord,
} from "@fit-analyzer/shared";
import type { ImportPayload } from "./activityImporter.js";
import { summarizeRideRecords } from "./rideSummary.js";

// ─── Strava API response shapes ───────────────────────────────────────────────

export interface StravaActivity {
	id: number;
	name: string;
	type: string;
	sport_type: string;
	start_date: string;
	moving_time: number;
	elapsed_time: number;
	distance?: number;
	average_watts?: number;
	max_watts?: number;
	average_heartrate?: number;
	max_heartrate?: number;
	average_cadence?: number;
	kilojoules?: number;
	location_city?: string | null;
	location_state?: string | null;
	location_country?: string | null;
}

interface StravaNumericStream {
	type: string;
	data: number[];
}

interface StravaLatLngStream {
	type: string;
	data: [number, number][];
}

export interface StravaStreams {
	time?: StravaNumericStream;
	watts?: StravaNumericStream;
	heartrate?: StravaNumericStream;
	cadence?: StravaNumericStream;
	velocity_smooth?: StravaNumericStream;
	grade_smooth?: StravaNumericStream;
	latlng?: StravaLatLngStream;
}

export interface StravaLap {
	start_index: number;
	end_index: number;
	average_watts?: number;
	average_heartrate?: number;
	average_cadence?: number;
}

// ─── Ride-type filter ─────────────────────────────────────────────────────────

export const RIDE_TYPES = new Set(["Ride", "VirtualRide", "EBikeRide"]);

/** Returns true if the Strava activity is a ride we should import. */
export function isRideActivity(activity: StravaActivity): boolean {
	return RIDE_TYPES.has(activity.type) || RIDE_TYPES.has(activity.sport_type);
}

// ─── Stream → record converters ───────────────────────────────────────────────

/** Build StoredRecord[] from Strava streams (key_by_type format). */
export function buildRecords(
	startDate: Date,
	streams: StravaStreams,
): StoredRecord[] {
	const timeData = streams.time?.data ?? [];
	const wattsData = streams.watts?.data ?? [];
	const hrData = streams.heartrate?.data ?? [];
	const cadData = streams.cadence?.data ?? [];
	const velData = streams.velocity_smooth?.data ?? [];
	const gradeData = streams.grade_smooth?.data ?? [];
	const latLngData = streams.latlng?.data ?? [];

	return timeData.map((elapsed, i) => ({
		timestamp: new Date(startDate.getTime() + elapsed * 1000).toISOString(),
		elapsedSeconds: elapsed,
		power: wattsData[i] ?? null,
		heartRate: hrData[i] ?? null,
		cadence: cadData[i] ?? null,
		speed: velData[i] != null ? Math.round(velData[i] * 3.6 * 10) / 10 : null,
		gradient: gradeData[i] ?? null,
		lat: latLngData[i]?.[0] ?? null,
		lng: latLngData[i]?.[1] ?? null,
	}));
}

/**
 * Build ActivitySummary entirely from raw stream data.
 * Nothing is taken from Strava's pre-computed API fields.
 *
 * The maths live in rideSummary.ts so every importer summarises a ride the
 * same way; this wrapper only adapts Strava's field names.
 */
export function buildSummary(
	activity: StravaActivity,
	records: StoredRecord[],
): ActivitySummary {
	return summarizeRideRecords({
		date: activity.start_date.slice(0, 10),
		// moving_time matches Garmin's totalTimerTime (excludes pauses; the time
		// stream runs 0→elapsed_time, which overshoots by the total paused time).
		durationSeconds: activity.moving_time,
		distanceMeters: activity.distance ?? null,
		records,
		location: {
			city: activity.location_city ?? null,
			state: activity.location_state ?? null,
			country: activity.location_country ?? null,
		},
	});
}

/** Build LapMarker[] from Strava laps, converting stream indices to elapsed seconds. */
export function buildLaps(laps: StravaLap[], timeArr: number[]): LapMarker[] {
	return laps.map((lap) => ({
		startSeconds: timeArr[lap.start_index] ?? lap.start_index,
		endSeconds:
			timeArr[Math.min(lap.end_index, timeArr.length - 1)] ?? lap.end_index,
		avgPower: lap.average_watts ?? null,
		avgHeartRate: lap.average_heartrate ?? null,
		avgCadence: lap.average_cadence ?? null,
	}));
}

// ─── Fetch seam ───────────────────────────────────────────────────────────────

/**
 * Injectable fetch interface. The default implementation uses the global
 * `fetch`; tests pass in a fake that returns canned Strava responses.
 */
export interface StravaFetch {
	/** Fetch the activity object. Throws on any error. */
	fetchActivity(
		stravaActivityId: number,
		accessToken: string,
	): Promise<StravaActivity>;
	/**
	 * Fetch the streams (time/watts/heartrate/...). Empty when the activity has
	 * none (404, e.g. a manual entry); throws on every other error.
	 */
	fetchStreams(
		stravaActivityId: number,
		accessToken: string,
	): Promise<StravaStreams>;
	/** Fetch laps. Empty on 404; throws on every other error. */
	fetchLaps(
		stravaActivityId: number,
		accessToken: string,
	): Promise<StravaLap[]>;
}

const STRAVA_API = "https://www.strava.com/api/v3";

export class StravaApiError extends ProviderHttpError {
	constructor(status: number, what: string) {
		super(status, `Failed to fetch ${what}: ${status}`);
	}
}

export function stravaGet(path: string, token: string): Promise<Response> {
	return overNetwork(
		fetch(`${STRAVA_API}${path}`, {
			headers: { Authorization: `Bearer ${token}` },
		}),
	);
}

export const defaultStravaFetch: StravaFetch = {
	async fetchActivity(id, token) {
		const res = await stravaGet(`/activities/${id}`, token);
		if (!res.ok) throw new StravaApiError(res.status, `activity ${id}`);
		return (await overNetwork(res.json())) as StravaActivity;
	},
	async fetchStreams(id, token) {
		const res = await stravaGet(
			`/activities/${id}/streams?keys=time,watts,heartrate,cadence,velocity_smooth,grade_smooth,latlng&key_by_type=true`,
			token,
		);
		if (res.status === 404) return {};
		if (!res.ok) throw new StravaApiError(res.status, `streams of ${id}`);
		return (await overNetwork(res.json())) as StravaStreams;
	},
	async fetchLaps(id, token) {
		const res = await stravaGet(`/activities/${id}/laps`, token);
		if (res.status === 404) return [];
		if (!res.ok) throw new StravaApiError(res.status, `laps of ${id}`);
		return (await overNetwork(res.json())) as StravaLap[];
	},
};

// ─── Adapter ──────────────────────────────────────────────────────────────────

/**
 * Outcome of a single Strava activity fetch+transform.
 *
 * - `{ payload }` — the activity is a ride and was transformed successfully;
 *   the caller hands the payload to `importActivity`.
 * - `{ skipped: "not-a-ride" }` — activity type is not in the ride set; the
 *   caller should not retry.
 */
export type StravaAdapterResult =
	| { payload: ImportPayload }
	| { skipped: "not-a-ride" };

/**
 * Fetch a single Strava activity (activity, streams, laps) and transform it
 * into a normalized {@link ImportPayload}. Does NOT touch SQLite — the caller
 * is responsible for calling `importActivity` with the returned payload.
 *
 * Returns `{ skipped: "not-a-ride" }` when the activity's type is not in the
 * ride set, so the caller can skip without retrying.
 */
export async function stravaActivityToPayload(
	userId: string,
	stravaActivityId: number,
	accessToken: string,
	fetcher: StravaFetch = defaultStravaFetch,
): Promise<StravaAdapterResult> {
	const activity = await fetcher.fetchActivity(stravaActivityId, accessToken);
	if (!isRideActivity(activity)) {
		return { skipped: "not-a-ride" };
	}

	const streams = await fetcher.fetchStreams(stravaActivityId, accessToken);
	const laps = await fetcher.fetchLaps(stravaActivityId, accessToken);

	const timeArr = streams.time?.data ?? [];
	const startDate = new Date(activity.start_date);

	const records = buildRecords(startDate, streams);
	const summary = buildSummary(activity, records);
	const lapMarkers = buildLaps(laps, timeArr);

	return {
		payload: {
			source: "strava",
			sourceActivityId: String(stravaActivityId),
			records,
			summary,
			laps: lapMarkers,
			userId,
			recording: {
				startedAt: startDate.toISOString(),
				endedAt: new Date(
					startDate.getTime() + (activity.elapsed_time ?? 0) * 1000,
				).toISOString(),
			},
		},
	};
}
