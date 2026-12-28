/**
 * The one rule for "is this the same ride?", used when an import meets a stored
 * ride and when it meets a deleted one. Every importer stores real UTC
 * instants, so rides compare directly, without a timezone.
 */

/**
 * How far apart two providers may start the same ride. The Strava description
 * publisher shares it, so it does not drop a link the importer made.
 */
export const SAME_RIDE_START_TOLERANCE_MS = 2 * 60_000;

/** When a ride was recorded, as stored on activities and tombstones. */
export interface RecordedSpan {
	startedAt: string | null;
	endedAt: string | null;
	/** `totalTimerTime`: timer time in FIT files, moving time elsewhere. */
	duration: number | null;
}

/**
 * Selects a {@link RecordedSpan} from `activities`. Rows older than the
 * started_at and ended_at columns fall back to their records.
 */
export const RECORDED_SPAN_COLUMNS = `
	COALESCE(started_at, CASE WHEN json_valid(records)
	  THEN json_extract(records, '$[0].timestamp') END) AS startedAt,
	COALESCE(ended_at, CASE WHEN json_valid(records)
	  THEN json_extract(records, '$[#-1].timestamp') END) AS endedAt,
	CASE WHEN json_valid(summary)
	  THEN json_extract(summary, '$.totalTimerTime') END AS duration`;

/** Start, end and duration in milliseconds; null without a usable start. */
function measure(span: RecordedSpan) {
	const start = Date.parse(span.startedAt ?? "");
	if (!Number.isFinite(start)) return null;
	const duration = (Number(span.duration) || 0) * 1000;
	// A ride lasts at least its duration, even when its records are cut short.
	const end = Math.max(Date.parse(span.endedAt ?? "") || 0, start + duration);
	return { start, end, duration };
}

function similarLength(a: number, b: number): boolean {
	return Math.abs(a - b) <= Math.max(120_000, Math.max(a, b) * 0.03);
}

/**
 * How far apart two recordings of the same ride start, in milliseconds; null
 * when they are different rides. They must start together and overlap. Then
 * either the durations or the whole recordings, stops included, must be about
 * as long: providers disagree on whether a stop counts towards the duration.
 */
export function sameRideStartDelta(
	first: RecordedSpan,
	second: RecordedSpan,
): number | null {
	const a = measure(first);
	const b = measure(second);
	if (!a || !b) return null;
	const delta = Math.abs(a.start - b.start);
	if (delta > SAME_RIDE_START_TOLERANCE_MS) return null;
	// One after the other, e.g. an aborted recording and the real one.
	if (Math.min(a.end, b.end) <= Math.max(a.start, b.start)) return null;
	return similarLength(a.duration, b.duration) ||
		similarLength(a.end - a.start, b.end - b.start)
		? delta
		: null;
}
