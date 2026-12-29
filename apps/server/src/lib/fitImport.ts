import {
	type LapMarker,
	type ActivitySummary,
	type ParsedActivity,
	type StoredRecord,
	parseFit,
} from "@fit-analyzer/shared";

/** A parsed recording as the importer stores it. */
export interface StoredRecording {
	records: StoredRecord[];
	summary: ActivitySummary;
	laps: LapMarker[];
}

/** The bytes are not a FIT recording this app can store. */
export class InvalidFitError extends Error {
	constructor(message: string, options?: ErrorOptions) {
		super(message, options);
		this.name = "InvalidFitError";
	}
}

/** Timestamps are Dates while parsing and ISO strings in storage. */
export function toStoredRecording(activity: ParsedActivity): StoredRecording {
	return {
		records: activity.records.map((record) => ({
			...record,
			timestamp: record.timestamp.toISOString(),
		})),
		summary: activity.summary,
		laps: activity.laps,
	};
}

/** Parse the bytes of an uploaded .fit file. Throws {@link InvalidFitError}. */
export function parseFitUpload(bytes: ArrayBuffer): StoredRecording {
	try {
		return toStoredRecording(parseFit(bytes));
	} catch (error) {
		// parseFit reads untrusted bytes: whatever it throws is about the file.
		const message =
			error instanceof Error ? error.message : "Could not read the FIT file";
		throw new InvalidFitError(message, { cause: error });
	}
}
