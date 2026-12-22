import type {
	ActivitySummary,
	Interval,
	LapMarker,
	StoredRecord,
} from "@fit-analyzer/shared";

/** Format a ride's summary, laps and intervals for a coach prompt. */
export function formatRideContext(
	activityId: string,
	activity: {
		summary: ActivitySummary;
		records: StoredRecord[];
		laps: LapMarker[];
		intervals: Interval[];
	},
): string {
	const { summary, records, laps, intervals } = activity;
	const durationMin = Math.round(summary.totalTimerTime / 60);
	let text = `Activity ID: ${activityId}\n`;
	text += `Ride date: ${summary.date}\n`;
	text += `Duration: ${durationMin} minutes\n`;
	if (summary.totalDistanceKm != null)
		text += `Distance: ${summary.totalDistanceKm.toFixed(1)} km\n`;
	if (summary.avgPower != null)
		text += `Average power: ${summary.avgPower} W\n`;
	if (summary.normalizedPower != null)
		text += `Normalized power: ${summary.normalizedPower} W\n`;
	if (summary.maxPower != null) text += `Max power: ${summary.maxPower} W\n`;
	if (summary.avgHeartRate != null)
		text += `Average heart rate: ${summary.avgHeartRate} bpm\n`;
	if (summary.maxHeartRate != null)
		text += `Max heart rate: ${summary.maxHeartRate} bpm\n`;
	if (summary.avgCadence != null)
		text += `Average cadence: ${summary.avgCadence} rpm\n`;
	if (summary.totalWork != null)
		text += `Total work: ${summary.totalWork} kJ\n`;
	if (summary.peak1minPower != null)
		text += `Peak 1 min power: ${summary.peak1minPower} W\n`;
	if (summary.peak5minPower != null)
		text += `Peak 5 min power: ${summary.peak5minPower} W\n`;
	if (summary.peak20minPower != null)
		text += `Peak 20 min power: ${summary.peak20minPower} W\n`;

	text += `\nRecords: ${records.length} data points.\n`;

	if (laps.length > 0) {
		text += `\nLaps (${laps.length}):\n`;
		for (const [i, lap] of laps.entries()) {
			const lapMin = Math.round((lap.endSeconds - lap.startSeconds) / 60);
			text += `- Lap ${i + 1}: ${lapMin} min`;
			if (lap.avgPower != null) text += `, avg ${lap.avgPower} W`;
			if (lap.avgHeartRate != null) text += `, avg HR ${lap.avgHeartRate} bpm`;
			text += "\n";
		}
	}

	if (intervals.length > 0) {
		text += `\nDetected intervals (${intervals.length}):\n`;
		for (const [i, int] of intervals.entries()) {
			const intMin = Math.round(int.duration / 60);
			text += `- Interval ${i + 1}: ${intMin} min`;
			if (int.avgPower != null) text += `, avg ${int.avgPower} W`;
			if (int.normalizedPower != null) text += `, NP ${int.normalizedPower} W`;
			if (int.avgHeartRate != null) text += `, avg HR ${int.avgHeartRate} bpm`;
			text += "\n";
		}
	}

	return text;
}
