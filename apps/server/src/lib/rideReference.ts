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
	switch (source) {
		case "strava":
			return `strava:${sourceId}`;
		case "wahoo":
			return `wahoo:${sourceId}`;
		case "intervals-icu":
			return `intervals-icu:${sourceId}`;
		case "fit-upload": {
			const startInstant = records[0]?.timestamp ?? summary.date;
			return `fit:${startInstant}:${summary.totalTimerTime}`;
		}
	}
}
