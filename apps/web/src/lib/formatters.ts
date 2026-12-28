import type { ActivitySummary, Interval } from "@fit-analyzer/shared";

export function formatElapsedTime(totalSeconds: number): string {
	const hours = Math.floor(totalSeconds / 3600);
	const minutes = Math.floor((totalSeconds % 3600) / 60);
	const seconds = Math.floor(totalSeconds % 60);

	if (hours > 0) {
		return `${hours}:${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
	}
	return `${minutes}:${String(seconds).padStart(2, "0")}`;
}

/** Format seconds as "2h 5m" or "45m", dropping the seconds. */
export function formatHoursMinutes(totalSeconds: number): string {
	const hours = Math.floor(totalSeconds / 3600);
	const minutes = Math.floor((totalSeconds % 3600) / 60);
	return hours > 0 ? `${hours}h ${minutes}m` : `${minutes}m`;
}

/** Parse a server timestamp; SQLite's "YYYY-MM-DD HH:MM:SS" has no zone but is UTC. */
export function parseUtc(value: string): Date {
	const hasZone = /(Z|[+-]\d\d:?\d\d)$/.test(value);
	return new Date(hasZone ? value : `${value.replace(" ", "T")}Z`);
}

export function utcToLocaleString(value: string): string {
	return parseUtc(value).toLocaleString();
}

/** The calendar day in the viewer's own timezone, as YYYY-MM-DD. */
export function localIsoDate(date = new Date()): string {
	const month = String(date.getMonth() + 1).padStart(2, "0");
	const day = String(date.getDate()).padStart(2, "0");
	return `${date.getFullYear()}-${month}-${day}`;
}

export function formatCopyBoxText(
	summary: ActivitySummary,
	intervals: Interval[],
): string {
	const lines: string[] = [];

	const weekday = new Date(`${summary.date}T00:00:00`).toLocaleDateString(
		"en-US",
		{ weekday: "long" },
	);
	lines.push(`- Date: ${summary.date} (${weekday})`);
	lines.push(`- Peak 1min Power: ${summary.peak1minPower ?? "N/A"}`);
	lines.push(`- Peak 5min Power: ${summary.peak5minPower ?? "N/A"}`);
	lines.push("");
	lines.push(
		`- total_timer_time: ${summary.totalTimerTime ? Math.round(summary.totalTimerTime) : "N/A"}`,
	);
	lines.push(`- total_distance_km: ${summary.totalDistanceKm ?? "N/A"}`);
	lines.push(`- avg_power: ${summary.avgPower ?? "N/A"}`);
	lines.push(`- normalized_power: ${summary.normalizedPower ?? "N/A"}`);
	lines.push(`- max_power: ${summary.maxPower ?? "N/A"}`);
	lines.push(`- avg_heartRate: ${summary.avgHeartRate ?? "N/A"}`);
	lines.push(`- max_heartRate: ${summary.maxHeartRate ?? "N/A"}`);
	lines.push(`- avg_cadence: ${summary.avgCadence ?? "N/A"}`);
	lines.push(`- normalized_cadence: ${summary.normalizedCadence ?? "N/A"}`);
	lines.push(
		`- total_work: ${summary.totalWork ? Math.round(summary.totalWork) : "N/A"}`,
	);

	if (intervals.length > 0) {
		lines.push("");
		lines.push("Intervals:");
		for (let i = 0; i < intervals.length; i++) {
			const interval = intervals[i];
			const start = formatElapsedTime(interval.startSeconds);
			const dur = formatElapsedTime(interval.duration);
			const power = interval.avgPower ?? "—";
			const hr = interval.avgHeartRate ?? "—";
			const cad = interval.avgCadence ?? "—";
			lines.push(
				`  ${i + 1}. ${start} | ${dur} | ${power}W ${hr}bpm ${cad}rpm`,
			);
		}
	}

	return lines.join("\n");
}

/** Format a whole number of minutes as "45m", "2h" or "2h 15m". */
export function formatMinutes(totalMinutes: number): string {
	const rounded = Math.max(0, Math.round(totalMinutes));
	const hours = Math.floor(rounded / 60);
	const minutes = rounded % 60;
	if (hours === 0) return `${minutes}m`;
	if (minutes === 0) return `${hours}h`;
	return `${hours}h ${minutes}m`;
}

/** Format a YYYY-MM-DD day in the viewer's locale. */
export function formatDay(
	date: string,
	options?: Intl.DateTimeFormatOptions,
): string {
	return new Date(`${date}T00:00:00`).toLocaleDateString(
		undefined,
		options ?? { month: "short", day: "numeric", year: "numeric" },
	);
}
