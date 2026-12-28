import type { ActivitySummary, StoredRecord } from "@fit-analyzer/shared";

/** Origin of an imported activity, matching activityImporter's ActivitySource. */
export type RideReferenceSource =
	| "strava"
	| "wahoo"
	| "intervals-icu"
	| "fit-upload";

/**
 * The stable identity of a ride across re-imports and source stamping. A local
 * `activities.id` changes when an import replaces the row, so triggers and
 * check-in subjects key off this reference instead.
 */
export function computeRideReference(input: {
	source: RideReferenceSource;
	sourceId: string;
	records: Pick<StoredRecord, "timestamp">[];
	summary: Pick<ActivitySummary, "date" | "totalTimerTime">;
}): string {
	const { source, sourceId, records, summary } = input;
	if (source !== "fit-upload") return `${source}:${sourceId}`;
	const startInstant = records[0]?.timestamp ?? summary.date;
	return `fit:${startInstant}:${summary.totalTimerTime}`;
}

export interface RideReferenceColumns {
	stravaActivityId?: string | null;
	wahooActivityId?: string | null;
	intervalsIcuActivityId?: string | null;
}

/**
 * Resolve a ride reference from the legacy source-id columns, falling back to
 * the FIT reference derived from the records and summary.
 */
export function rideReferenceFromSourceColumns(input: {
	columns: RideReferenceColumns;
	records: Pick<StoredRecord, "timestamp">[];
	summary: Pick<ActivitySummary, "date" | "totalTimerTime">;
}): string {
	const { columns } = input;
	if (columns.stravaActivityId) return `strava:${columns.stravaActivityId}`;
	if (columns.wahooActivityId) return `wahoo:${columns.wahooActivityId}`;
	if (columns.intervalsIcuActivityId) {
		return `intervals-icu:${columns.intervalsIcuActivityId}`;
	}
	return computeRideReference({
		source: "fit-upload",
		sourceId: "",
		records: input.records,
		summary: input.summary,
	});
}
