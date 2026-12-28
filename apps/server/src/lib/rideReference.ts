import type { ActivitySummary, StoredRecord } from "@fit-analyzer/shared";

/** Origin of an imported activity, matching activityImporter's ActivitySource. */
export type RideReferenceSource =
	| "strava"
	| "wahoo"
	| "intervals-icu"
	| "fit-upload";

/**
 * The stable identity of a ride across re-imports and source stamping. It names
 * the source the ride was first imported from. Triggers and check-in subjects
 * key off it, so they still resolve when a deleted ride is imported again under
 * a new `activities.id`.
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
 * the FIT reference derived from the records and summary. Such a row got its
 * Wahoo id only by being imported from Wahoo, while a Strava id could also be
 * linked later to publish a description: Wahoo goes first.
 */
export function rideReferenceFromSourceColumns(input: {
	columns: RideReferenceColumns;
	records: Pick<StoredRecord, "timestamp">[];
	summary: Pick<ActivitySummary, "date" | "totalTimerTime">;
}): string {
	const { columns } = input;
	if (columns.wahooActivityId) return `wahoo:${columns.wahooActivityId}`;
	if (columns.stravaActivityId) return `strava:${columns.stravaActivityId}`;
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
