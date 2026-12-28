import {
	computeNormalizedPower,
	computeNormalizedCadence,
	type ActivityRecord,
	type Interval,
	type LapMarker,
	type SelectionStats,
} from "@fit-analyzer/shared";

const EMPTY_SELECTION_STATS: SelectionStats = {
	avgPower: null,
	normalizedPower: null,
	avgHeartRate: null,
	avgCadence: null,
	normalizedCadence: null,
	duration: 0,
};

export function computeAverages(records: ActivityRecord[]): SelectionStats {
	if (records.length === 0) {
		return EMPTY_SELECTION_STATS;
	}

	const includedRecords = records.filter((r) => r.cadence !== 0);
	const validPower = includedRecords.filter((r) => r.power !== null);
	const validHR = includedRecords.filter((r) => r.heartRate !== null);
	const validCadence = includedRecords.filter((r) => r.cadence !== null);
	const duration = records.slice(0, -1).reduce((total, record, index) => {
		if (record.cadence === 0) return total;

		const nextRecord = records[index + 1];
		const sampleDuration = nextRecord.elapsedSeconds - record.elapsedSeconds;

		return sampleDuration > 0 ? total + sampleDuration : total;
	}, 0);

	return {
		avgPower: validPower.length
			? Math.round(
					validPower.reduce((s, r) => s + (r.power ?? 0), 0) /
						validPower.length,
				)
			: null,
		normalizedPower: computeNormalizedPower(records),
		avgHeartRate: validHR.length
			? Math.round(
					validHR.reduce((s, r) => s + (r.heartRate ?? 0), 0) / validHR.length,
				)
			: null,
		avgCadence: validCadence.length
			? Math.round(
					validCadence.reduce((s, r) => s + (r.cadence ?? 0), 0) /
						validCadence.length,
				)
			: null,
		normalizedCadence: computeNormalizedCadence(records),
		duration,
	};
}

/** The interval covering `startSeconds`..`endSeconds`, with its averages. */
function intervalForRange(
	records: ActivityRecord[],
	index: number,
	startSeconds: number,
	endSeconds: number,
): Interval {
	const slice = records.filter(
		(r) => r.elapsedSeconds >= startSeconds && r.elapsedSeconds <= endSeconds,
	);
	return { index, startSeconds, endSeconds, ...computeAverages(slice) };
}

/**
 * Generate one interval per lap marker, each starting at the lap's start
 * and lasting `intervalSeconds` (capped at activity end).
 */
function computeLapIntervals(
	records: ActivityRecord[],
	laps: LapMarker[],
	intervalSeconds: number,
): Interval[] {
	if (laps.length < 2 || intervalSeconds <= 0 || records.length === 0) {
		return [];
	}

	const maxSeconds = records[records.length - 1].elapsedSeconds;

	// Skip the first lap (warmup/start) — intervals begin from lap 2
	return laps
		.slice(1)
		.map((lap, idx) =>
			intervalForRange(
				records,
				idx,
				lap.startSeconds,
				Math.min(lap.startSeconds + intervalSeconds, maxSeconds),
			),
		);
}

/** Interval length in seconds from the minutes field; 0 when unset or invalid. */
export function parseIntervalSeconds(minutes: string): number {
	const value = Number.parseFloat(minutes);
	return value > 0 ? Math.round(value * 60) : 0;
}

export interface RideIntervals {
	/** The length field as typed, in minutes. */
	minutes: string;
	customRanges: [number, number][];
	/** Derived from the laps and `minutes`. */
	laps: Interval[];
	/** Derived from `customRanges`, in the same order. */
	custom: Interval[];
}

/** Everything the ride page shows about intervals, from the two editable inputs. */
export function buildRideIntervals(
	activity: { records: ActivityRecord[]; laps: LapMarker[] },
	minutes: string,
	customRanges: [number, number][],
): RideIntervals {
	return {
		minutes,
		customRanges,
		laps: computeLapIntervals(
			activity.records,
			activity.laps,
			parseIntervalSeconds(minutes),
		),
		custom: customRanges.map(([start, end], idx) =>
			intervalForRange(activity.records, idx, start, end),
		),
	};
}
