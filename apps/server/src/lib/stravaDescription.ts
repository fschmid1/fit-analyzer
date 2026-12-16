import type { ActivitySummary, Interval } from "@fit-analyzer/shared";

/**
 * The description fit-analyzer writes to a Strava activity.
 *
 * Pure functions only: derive a short workout label from the summary and
 * intervals we already store, render it as a marked block, and merge that block
 * into whatever the athlete or another uploader wrote. No I/O, no model call —
 * the text is deterministic, which is what keeps Strava Data out of an AI
 * pipeline (see docs/research/strava-auto-activity-descriptions.md §3).
 *
 * The markers are what make the merge safe: they are the only way to tell our
 * block from text we must never touch. Existing description text is preserved
 * verbatim; only the block between the markers is ever replaced or removed.
 */

export const DESCRIPTION_START_MARKER = "[fit-analyzer]";
export const DESCRIPTION_END_MARKER = "[/fit-analyzer]";

/** Strava's UI caps descriptions at ~1,000 chars; stay well below it. */
export const MAX_DESCRIPTION_LENGTH = 900;

const CRLF = "\r\n";
const SEPARATOR = `${CRLF}${CRLF}`;

/** How much of the ride the block carries. `off` only disables auto-publish. */
export type StravaDescriptionRenderMode = "compact" | "detailed";

export interface WorkoutLabelInput {
	summary: ActivitySummary;
	intervals: Interval[];
	/** Athlete FTP in watts; without it the focus word falls back to HR. */
	ftp: number | null;
	/** Athlete max heart rate, used only when FTP is unknown. */
	maxHr?: number | null;
}

export interface RenderedDescription {
	/** The complete marked block, CRLF line endings. */
	text: string;
	label: string;
	/** The metrics line, or null in compact mode / when no metric is known. */
	metrics: string | null;
}

// ─── Formatting helpers ──────────────────────────────────────────────────────

/** `1h15`, `45m`, `2h` — the compact duration Strava descriptions use. */
export function formatDuration(seconds: number): string {
	const totalMinutes = Math.max(0, Math.round(seconds / 60));
	const hours = Math.floor(totalMinutes / 60);
	const minutes = totalMinutes % 60;
	if (hours === 0) return `${minutes}m`;
	if (minutes === 0) return `${hours}h`;
	return `${hours}h${String(minutes).padStart(2, "0")}`;
}

function roundPower(watts: number): number {
	return Math.round(watts / 5) * 5;
}

/** One line of `1h15 · 27.7 km · NP 231 W · 902 kJ · HR 152`; missing values omitted. */
export function formatMetricsLine(summary: ActivitySummary): string | null {
	const parts: string[] = [];

	if (Number.isFinite(summary.totalTimerTime) && summary.totalTimerTime > 0) {
		parts.push(formatDuration(summary.totalTimerTime));
	}
	if (summary.totalDistanceKm != null) {
		parts.push(`${summary.totalDistanceKm.toFixed(1)} km`);
	}
	if (summary.normalizedPower != null) {
		parts.push(`NP ${Math.round(summary.normalizedPower)} W`);
	}
	// The stored summary keeps total work in joules; Strava descriptions use kJ.
	if (summary.totalWork != null) {
		parts.push(`${Math.round(summary.totalWork / 1000)} kJ`);
	}
	if (summary.avgHeartRate != null) {
		parts.push(`HR ${Math.round(summary.avgHeartRate)}`);
	}

	return parts.length > 0 ? parts.join(" · ") : null;
}

// ─── Workout label ───────────────────────────────────────────────────────────

function mean(values: number[]): number | null {
	const present = values.filter((value) => Number.isFinite(value));
	if (present.length === 0) return null;
	return present.reduce((sum, value) => sum + value, 0) / present.length;
}

function isSimilar(values: number[], tolerance: number): boolean {
	const present = values.filter((value) => Number.isFinite(value));
	if (present.length < 2) return false;
	const max = Math.max(...present);
	const min = Math.min(...present);
	if (max <= 0) return false;
	return max - min <= max * tolerance;
}

/** Zone ceilings as a fraction of FTP, low to high; above the last is VO2max. */
const POWER_ZONES: [number, string][] = [
	[0.55, "Recovery"],
	[0.75, "Endurance"],
	[0.9, "Tempo"],
	[1.05, "Threshold"],
];

/** Heart-rate ceilings as a fraction of max HR, low to high. */
const HEART_RATE_ZONES: [number, string][] = [
	[0.6, "Recovery"],
	[0.7, "Endurance"],
	[0.8, "Tempo"],
	[0.9, "Threshold"],
];

function focusFromRatio(ratio: number, zones: [number, string][]): string {
	for (const [ceiling, focus] of zones) {
		if (ratio < ceiling) return focus;
	}
	return "VO2max";
}

function focusFromPower(watts: number, ftp: number): string {
	return focusFromRatio(watts / ftp, POWER_ZONES);
}

function focusFromHeartRate(avgHr: number, maxHr: number): string {
	return focusFromRatio(avgHr / maxHr, HEART_RATE_ZONES);
}

/**
 * A shape phrase for the intervals: `4×8 min` for a set of similar efforts,
 * `20 min` for one long effort, otherwise `steady`.
 */
function deriveShape(intervals: Interval[]): string {
	if (intervals.length === 0) return "steady";

	const durations = intervals.map((interval) => interval.duration);
	const powers = intervals
		.map((interval) => interval.avgPower)
		.filter((value): value is number => value != null);

	if (intervals.length === 1) {
		const minutes = Math.max(1, Math.round(intervals[0].duration / 60));
		return intervals[0].duration >= 300 ? `${minutes} min` : "steady";
	}

	const similarDurations = isSimilar(durations, 0.15);
	const similarPower = powers.length < 2 || isSimilar(powers, 0.1);
	if (similarDurations && similarPower) {
		const minutes = Math.max(1, Math.round((mean(durations) ?? 0) / 60));
		return `${intervals.length}×${minutes} min`;
	}

	return "steady";
}

/**
 * `Threshold · 4×8 min @ 240 W`. The focus word is omitted when neither FTP nor
 * max heart rate is known: a guess is worse than a missing word.
 */
export function deriveWorkoutLabel(input: WorkoutLabelInput): string {
	const { summary, intervals, ftp, maxHr } = input;
	const shape = deriveShape(intervals);

	const intervalPower = mean(
		intervals
			.map((interval) => interval.avgPower)
			.filter((value): value is number => value != null),
	);
	const intervalHeartRate = mean(
		intervals
			.map((interval) => interval.avgHeartRate)
			.filter((value): value is number => value != null),
	);

	const effortPower =
		intervalPower ?? summary.normalizedPower ?? summary.avgPower ?? null;
	const effortHeartRate = intervalHeartRate ?? summary.avgHeartRate ?? null;

	let focus: string | null = null;
	if (ftp != null && ftp > 0 && effortPower != null) {
		focus = focusFromPower(effortPower, ftp);
	} else if (maxHr != null && maxHr > 0 && effortHeartRate != null) {
		focus = focusFromHeartRate(effortHeartRate, maxHr);
	}

	// A steady ride reads better with normalized power; an interval set with
	// its own average, which is what the athlete actually held.
	const displayPower =
		intervalPower ?? summary.normalizedPower ?? summary.avgPower ?? null;

	const parts = focus ? [focus, shape] : [shape];
	let label = parts.join(" · ");
	if (displayPower != null && displayPower > 0) {
		label += ` @ ${roundPower(displayPower)} W`;
	}
	return label;
}

// ─── Render ──────────────────────────────────────────────────────────────────

function buildBlock(label: string, metrics: string | null): string {
	const lines = [DESCRIPTION_START_MARKER, label];
	if (metrics) lines.push(metrics);
	lines.push(DESCRIPTION_END_MARKER);
	return lines.join(CRLF);
}

function stripMetricsLine(block: string): string {
	const lines = block.split(CRLF);
	if (lines.length <= 3) return block;
	return [lines[0], lines[1], lines[lines.length - 1]].join(CRLF);
}

/** Render the managed block, dropping the metrics line before ever cutting a marker. */
export function renderDescriptionBlock(
	input: WorkoutLabelInput & { mode: StravaDescriptionRenderMode },
): RenderedDescription {
	const label = deriveWorkoutLabel(input);
	let metrics =
		input.mode === "compact" ? null : formatMetricsLine(input.summary);

	let text = buildBlock(label, metrics);
	if (text.length > MAX_DESCRIPTION_LENGTH) {
		text = buildBlock(label, null);
		metrics = null;
	}
	return { text, label, metrics };
}

// ─── Merge ───────────────────────────────────────────────────────────────────

export type MergeSkipReason =
	| "athlete_edited"
	| "block_incomplete"
	| "too_long";

export type MergeResult =
	| { action: "write"; text: string }
	| { action: "skip"; reason: MergeSkipReason };

/** Strava stores CRLF; descriptions fetched from it may use either. */
export function normalizeLineEndings(text: string): string {
	return text.replace(/\r\n/g, "\n").replace(/\n/g, CRLF);
}

export function hasAnyMarker(current: string | null | undefined): boolean {
	if (!current) return false;
	return (
		current.includes(DESCRIPTION_START_MARKER) ||
		current.includes(DESCRIPTION_END_MARKER)
	);
}

/**
 * The athlete (or another app) changed our block since we last wrote it.
 * `lastPublished` is empty when we never published, so that is not an edit.
 */
export function isAthleteEdited(
	current: string | null | undefined,
	lastPublished: string | null | undefined,
): boolean {
	if (!current || !lastPublished) return false;
	if (!hasAnyMarker(current)) return false;
	return !normalizeLineEndings(current).includes(
		normalizeLineEndings(lastPublished),
	);
}

function replaceFirst(
	text: string,
	needle: string,
	replacement: string,
): string {
	const index = text.indexOf(needle);
	if (index === -1) return text;
	return text.slice(0, index) + replacement + text.slice(index + needle.length);
}

function replaceManagedRegion(
	text: string,
	replacement: string,
): string | null {
	const start = text.indexOf(DESCRIPTION_START_MARKER);
	const endMarker = text.indexOf(DESCRIPTION_END_MARKER);
	if (start === -1 || endMarker === -1 || endMarker < start) return null;
	return (
		text.slice(0, start) +
		replacement +
		text.slice(endMarker + DESCRIPTION_END_MARKER.length)
	);
}

function collapseBlankLines(text: string): string {
	return text.replace(/(\r\n){3,}/g, SEPARATOR);
}

/** The headline line without its ` @ 240 W` suffix. */
function stripHeadlinePower(block: string): string {
	return block.replace(/ @ \d+ W(?=\r\n)/, "");
}

/**
 * Merge a freshly rendered block into the remote description.
 *
 * 1. Empty description → write the block.
 * 2. Our last published block is present → replace exactly that substring.
 * 3. Markers present but not our block → athlete edit; skip unless forced.
 * 4. No markers → append after a blank line; prior text is never removed.
 * 5. Too long → drop the metrics line, then the headline's power; still too
 *    long → skip. The markers are never cut.
 */
export function mergeDescription(input: {
	current: string | null | undefined;
	lastPublished: string | null | undefined;
	rendered: string;
	force?: boolean;
}): MergeResult {
	const current = normalizeLineEndings(input.current ?? "");
	const rendered = normalizeLineEndings(input.rendered);
	const lastPublished = input.lastPublished
		? normalizeLineEndings(input.lastPublished)
		: "";

	// Length guard. Each step replaces our block inside the candidate with a
	// shorter rendering; if even that does not fit we report rather than send a
	// block Strava's editor would truncate.
	const fit = (candidate: string): string | null => {
		if (candidate.length <= MAX_DESCRIPTION_LENGTH) return candidate;
		const shorter = [
			stripMetricsLine(rendered),
			stripHeadlinePower(stripMetricsLine(rendered)),
		];
		for (const replacement of shorter) {
			const reduced = replaceFirst(candidate, rendered, replacement);
			if (reduced.length <= MAX_DESCRIPTION_LENGTH) return reduced;
		}
		return null;
	};

	const writeOrSkip = (candidate: string): MergeResult => {
		const text = fit(candidate);
		return text
			? { action: "write", text }
			: { action: "skip", reason: "too_long" };
	};

	if (current.trim() === "") return writeOrSkip(rendered);

	if (lastPublished && current.includes(lastPublished)) {
		return writeOrSkip(replaceFirst(current, lastPublished, rendered));
	}

	if (hasAnyMarker(current)) {
		if (!input.force) return { action: "skip", reason: "athlete_edited" };
		const replaced = replaceManagedRegion(current, rendered);
		if (replaced == null) return { action: "skip", reason: "block_incomplete" };
		return writeOrSkip(replaced);
	}

	return writeOrSkip(`${current.trimEnd()}${SEPARATOR}${rendered}`);
}

export type RemoveSkipReason =
	| "not_found"
	| "athlete_edited"
	| "block_incomplete";

export type RemoveResult =
	| { action: "write"; text: string }
	| { action: "skip"; reason: RemoveSkipReason };

/** Remove our block, leaving every other character of the description alone. */
export function removeDescriptionBlock(input: {
	current: string | null | undefined;
	lastPublished: string | null | undefined;
	force?: boolean;
}): RemoveResult {
	const current = normalizeLineEndings(input.current ?? "");
	if (current.trim() === "") return { action: "skip", reason: "not_found" };

	const lastPublished = input.lastPublished
		? normalizeLineEndings(input.lastPublished)
		: "";

	if (lastPublished && current.includes(lastPublished)) {
		const text = collapseBlankLines(
			replaceFirst(current, lastPublished, ""),
		).trim();
		return { action: "write", text };
	}

	if (!hasAnyMarker(current)) return { action: "skip", reason: "not_found" };
	if (!input.force) return { action: "skip", reason: "athlete_edited" };

	const start = current.indexOf(DESCRIPTION_START_MARKER);
	const endMarker = current.indexOf(DESCRIPTION_END_MARKER);
	if (start === -1 || endMarker === -1 || endMarker < start) {
		return { action: "skip", reason: "block_incomplete" };
	}
	const withoutBlock =
		current.slice(0, start) +
		current.slice(endMarker + DESCRIPTION_END_MARKER.length);
	return { action: "write", text: collapseBlankLines(withoutBlock).trim() };
}

/** Stable content hash for the sync table (FNV-1a, no crypto dependency). */
export function hashDescription(text: string | null | undefined): string {
	if (!text) return "";
	let hash = 0x811c9dc5;
	for (let i = 0; i < text.length; i++) {
		hash ^= text.charCodeAt(i);
		hash = Math.imul(hash, 0x01000193);
	}
	return (hash >>> 0).toString(16).padStart(8, "0");
}
