import type {
	ActivitySummary,
	LapMarker,
	StoredRecord,
} from "@fit-analyzer/shared";
import type { Database, Statement } from "bun:sqlite";
import {
	PROVIDER_ID_COLUMNS,
	isActivityDeleted,
	isSameRideDeleted,
	restoreDeletedRide,
	type ProviderSource,
} from "./activityTombstones.js";
import { handleNewActivityForWaxedChainReminder } from "./waxedChainReminders.js";
import { getAthleteProfile, updateAthleteProfile } from "./athleteProfile.js";
import { inferLocationFromActivities } from "./athleteStats.js";
import { queueActivityAnalysis } from "./activityAnalysis.js";
import { enqueueStravaDescription } from "./stravaDescriptionWiring.js";
import { computeRideReference } from "./rideReference.js";
import {
	RECORDED_SPAN_COLUMNS,
	sameRideStartDelta,
	type RecordedSpan,
} from "./sameRide.js";

// ─── Public types ─────────────────────────────────────────────────────────────

/** Origin of an imported activity. */
export type ActivitySource = ProviderSource | "fit-upload";

/**
 * Normalized payload produced by an import adapter (Strava, Wahoo) or by the
 * FIT upload route. Pure data — no fetches, no I/O. The importer is the only
 * thing that touches SQLite or post-import side effects.
 */
export interface ImportPayload {
	source: ActivitySource;
	/** External activity id, unique per (userId, source). */
	sourceActivityId: string;
	records: StoredRecord[];
	summary: ActivitySummary;
	laps: LapMarker[];
	userId: string;
	/**
	 * When the provider says the ride was recorded. Places a ride that arrives
	 * without records; otherwise the records decide.
	 */
	recording?: { startedAt: string; endedAt: string };
}

export type ImportStatus = "imported" | "updated" | "skipped";

export interface ImportResult {
	status: ImportStatus;
	/** The stored row's id; null when a deleted ride was skipped. */
	id: string | null;
}

// ─── Side-effect seam (overridable in tests) ──────────────────────────────────

export interface ImportSideEffects {
	/**
	 * Called once per ride, when its records are first stored. Failures are
	 * logged and do not change the returned status — the activity is already
	 * persisted.
	 */
	notifyWaxedChain: (userId: string, records: StoredRecord[]) => Promise<void>;
	/**
	 * Called after commit to opportunistically infer the athlete's home
	 * location from recent activities. Synchronous, best-effort.
	 */
	maybeUpdateAthleteLocation: (userId: string) => void;
	/**
	 * Called after commit to put the ride in line for the coach's analysis.
	 * The analysis then runs on the server whether or not the athlete ever
	 * opens the ride. Failures are logged and never change the import result.
	 */
	queueAnalysis: (userId: string, activityId: string) => void;
	/**
	 * Called after commit, and when a stored ride is linked to its Strava
	 * activity, to debounce a Strava description publish. A no-op for athletes
	 * who did not opt in. Best-effort.
	 */
	queueDescription: (userId: string, activityId: string) => void;
}

const defaultSideEffects: ImportSideEffects = {
	notifyWaxedChain: handleNewActivityForWaxedChainReminder,
	maybeUpdateAthleteLocation: maybeUpdateAthleteLocationDefault,
	queueAnalysis: queueActivityAnalysis,
	queueDescription: enqueueStravaDescription,
};

/**
 * Update the athlete's inferred location from recent activities, but only if
 * they haven't set a location manually. Runs async and logs failures instead of
 * blocking the import path.
 *
 * Extracted verbatim from the Strava and Wahoo routes (where it was duplicated)
 * and given a single home here.
 */
function maybeUpdateAthleteLocationDefault(userId: string): void {
	const profile = getAthleteProfile(userId);
	if (profile.location) return;

	const inferred = inferLocationFromActivities(userId);
	if (!inferred) return;

	try {
		updateAthleteProfile(userId, { location: inferred });
		console.log(
			`[activityImporter] Inferred athlete location for user ${userId}: ${inferred}`,
		);
	} catch (err) {
		console.error(
			`[activityImporter] Failed to update inferred location for user ${userId}:`,
			err,
		);
	}
}

// ─── Prepared-statement cache ─────────────────────────────────────────────────

interface StoredRide {
	id: string;
	summary: string;
	records: string;
	laps: string;
	ride_ref: string | null;
}

interface Statements {
	/** The stored ride for a provider id. */
	findBySource: Record<ProviderSource, Statement<StoredRide, [string, string]>>;
	findById: Statement<StoredRide, [string]>;
	insert: Statement;
	/** Replace a ride's data in place; everything the athlete added stays. */
	update: Statement;
	/** Rides around a date that have no id from the provider yet. */
	sameRideCandidates: Record<
		ProviderSource,
		Statement<RecordedSpan & { id: string }, [string, string, string]>
	>;
	linkProviderId: Record<ProviderSource, Statement>;
}

const statementCache = new WeakMap<Database, Statements>();

/**
 * True when an import of this provider ride would do nothing: it is already
 * stored, or the athlete deleted it. Lets callers skip the download.
 */
export function isActivityKnown(
	db: Database,
	source: ProviderSource,
	sourceActivityId: string,
	userId: string,
): boolean {
	const stored = db
		.prepare(
			`SELECT 1 FROM activities WHERE user_id = ? AND ${PROVIDER_ID_COLUMNS[source]} = ?`,
		)
		.get(userId, sourceActivityId);
	return (
		stored != null || isActivityDeleted(db, source, sourceActivityId, userId)
	);
}

/** When the payload's ride was recorded, by its records if it has any. */
function recordedSpan(payload: ImportPayload): RecordedSpan {
	const { records, summary, recording } = payload;
	return {
		startedAt: records[0]?.timestamp || recording?.startedAt || null,
		endedAt: records.at(-1)?.timestamp || recording?.endedAt || null,
		duration: summary.totalTimerTime ?? null,
	};
}

/**
 * Find a stored ride that is the same ride as this import but has no id from
 * this provider yet. The closest start wins.
 */
function findSameRide(
	stmts: Statements,
	source: ProviderSource,
	payload: ImportPayload,
	span: RecordedSpan,
): string | null {
	const { date } = payload.summary;
	let best: string | null = null;
	let bestDelta = Number.POSITIVE_INFINITY;
	for (const row of stmts.sameRideCandidates[source].all(
		payload.userId,
		date,
		date,
	)) {
		const delta = sameRideStartDelta(row, span);
		if (delta !== null && delta < bestDelta) {
			best = row.id;
			bestDelta = delta;
		}
	}
	return best;
}

function getStatements(db: Database): Statements {
	let cached = statementCache.get(db);
	if (cached) return cached;

	const findBySource = (source: ProviderSource) =>
		db.prepare<StoredRide, [string, string]>(
			`SELECT id, summary, records, laps, ride_ref
			   FROM activities
			  WHERE user_id = ? AND ${PROVIDER_ID_COLUMNS[source]} = ?`,
		);

	// Providers date a ride by its UTC or its local day, so the same ride can be
	// stored under a neighbouring date.
	const sameRideCandidates = (source: ProviderSource) =>
		db.prepare<RecordedSpan & { id: string }, [string, string, string]>(
			`SELECT id, ${RECORDED_SPAN_COLUMNS}
			   FROM activities
			  WHERE user_id = ? AND ${PROVIDER_ID_COLUMNS[source]} IS NULL
			    AND substr(date, 1, 10) BETWEEN date(?, '-1 day') AND date(?, '+1 day')`,
		);

	const linkProviderId = (source: ProviderSource) =>
		db.prepare(
			`UPDATE activities SET ${PROVIDER_ID_COLUMNS[source]} = ? WHERE id = ?`,
		);

	cached = {
		findBySource: {
			strava: findBySource("strava"),
			wahoo: findBySource("wahoo"),
			"intervals-icu": findBySource("intervals-icu"),
		},
		findById: db.prepare(
			"SELECT id, summary, records, laps, ride_ref FROM activities WHERE id = ?",
		),
		insert: db.prepare(
			`INSERT INTO activities
          (id, date, summary, records, laps, intervals, user_id,
           strava_activity_id, wahoo_activity_id, intervals_icu_activity_id, ride_ref,
           started_at, ended_at)
         VALUES (?, ?, ?, ?, ?, '[]', ?, ?, ?, ?, ?, ?, ?)`,
		),
		update: db.prepare(
			// A report written without any records is worthless once they arrive.
			// The CASEs read the row as it was before this update.
			`UPDATE activities
			    SET analysis = CASE WHEN records = '[]' THEN NULL ELSE analysis END,
			        analysis_tool_calls =
			          CASE WHEN records = '[]' THEN NULL ELSE analysis_tool_calls END,
			        analysis_status =
			          CASE WHEN records = '[]' THEN NULL ELSE analysis_status END,
			        date = ?, summary = ?, records = ?, laps = ?,
			        ride_metrics = NULL, ride_ref = COALESCE(ride_ref, ?),
			        started_at = ?, ended_at = ?
			  WHERE id = ?`,
		),
		sameRideCandidates: {
			strava: sameRideCandidates("strava"),
			wahoo: sameRideCandidates("wahoo"),
			"intervals-icu": sameRideCandidates("intervals-icu"),
		},
		linkProviderId: {
			strava: linkProviderId("strava"),
			wahoo: linkProviderId("wahoo"),
			"intervals-icu": linkProviderId("intervals-icu"),
		},
	};
	statementCache.set(db, cached);
	return cached;
}

// ─── Public entry point ───────────────────────────────────────────────────────

export interface ImportOptions {
	/** Override the side-effect seam (tests inject fakes here). */
	sideEffects?: Partial<ImportSideEffects>;
}

/**
 * Persist an activity. A ride already stored under this (userId, source,
 * sourceActivityId) is updated in place: it keeps its id, intervals, chats,
 * ride reference and other providers' ids, and its report until the coach has
 * written a new one.
 *
 * A provider ride that is already stored from elsewhere is linked to that row
 * instead of inserted. Only the source a ride was first imported from may
 * change its data later, unless the row has no records yet.
 *
 * A provider ride the athlete deleted is skipped, on every path: poll, webhook,
 * history import and manual sync. For `fit-upload` there is no provider id, so
 * each call inserts a fresh row; that is also how a deleted ride is restored.
 *
 * After commit, fires the post-import side effects (waxed-chain reminder,
 * athlete location inference, activity analysis). Those are best-effort:
 * failures are logged and do not change the returned status.
 */
export async function importActivity(
	db: Database,
	payload: ImportPayload,
	options: ImportOptions = {},
): Promise<ImportResult> {
	const sideEffects: ImportSideEffects = {
		...defaultSideEffects,
		...options.sideEffects,
	};

	const stmts = getStatements(db);
	const { source, sourceActivityId, userId, records, summary, laps } = payload;
	const span = recordedSpan(payload);

	const queueDescription = (activityId: string) => {
		try {
			sideEffects.queueDescription(userId, activityId);
		} catch (err) {
			console.error(
				`[activityImporter] queueDescription failed for activity ${activityId}:`,
				err,
			);
		}
	};

	// FIT uploads have no external id: each upload is a fresh row.
	let existing: StoredRide | null = null;
	let newlyLinked = false;
	if (source !== "fit-upload") {
		existing = stmts.findBySource[source].get(userId, sourceActivityId);
		const knownDeleted =
			!existing && isActivityDeleted(db, source, sourceActivityId, userId);
		const sameRideId =
			existing || knownDeleted
				? null
				: findSameRide(stmts, source, payload, span);

		if (sameRideId) {
			stmts.linkProviderId[source].run(sourceActivityId, sameRideId);
			existing = stmts.findById.get(sameRideId);
			newlyLinked = true;
			console.log(
				`[activityImporter] Linked ${source} activity ${sourceActivityId} to existing activity ${sameRideId}`,
			);
		} else if (
			!existing &&
			(knownDeleted ||
				isSameRideDeleted(db, source, sourceActivityId, userId, span))
		) {
			console.log(
				`[activityImporter] Skipped ${source} activity ${sourceActivityId}: deleted by the athlete`,
			);
			return { status: "skipped", id: null };
		}
	}

	const summaryJson = JSON.stringify(summary);
	const recordsJson = JSON.stringify(records);
	const lapsJson = JSON.stringify(laps);
	const ownReference = computeRideReference({
		source,
		sourceId: sourceActivityId,
		records,
		summary,
	});
	const hadRecords = existing != null && existing.records !== "[]";

	if (existing) {
		// A webhook that fires twice delivers identical content.
		const unchanged =
			existing.summary === summaryJson &&
			existing.records === recordsJson &&
			existing.laps === lapsJson;
		// First imported from elsewhere and only linked to this provider. A
		// legacy row without a reference belongs to the provider that finds it.
		const ownedElsewhere = existing.ride_ref
			? existing.ride_ref !== ownReference
			: newlyLinked;
		// A provider that briefly has no streams must not wipe a recorded ride.
		// A linked one may only fill in records that are missing.
		const mustKeep =
			records.length === 0
				? hadRecords || ownedElsewhere
				: hadRecords && ownedElsewhere;
		if (unchanged || mustKeep) {
			console.log(
				`[activityImporter] Kept ${existing.id} as it is for ${source} activity ${sourceActivityId}`,
			);
			// The ride only now has a Strava activity to describe. Every other
			// side effect already ran when the ride was first imported.
			if (newlyLinked && source === "strava") queueDescription(existing.id);
			return { status: "skipped", id: existing.id };
		}
	}

	const id = existing?.id ?? crypto.randomUUID();
	if (existing) {
		stmts.update.run(
			summary.date,
			summaryJson,
			recordsJson,
			lapsJson,
			ownReference,
			span.startedAt,
			span.endedAt,
			id,
		);
	} else {
		db.transaction(() => {
			stmts.insert.run(
				id,
				summary.date,
				summaryJson,
				recordsJson,
				lapsJson,
				userId,
				source === "strava" ? sourceActivityId : null,
				source === "wahoo" ? sourceActivityId : null,
				source === "intervals-icu" ? sourceActivityId : null,
				ownReference,
				span.startedAt,
				span.endedAt,
			);
			if (source === "fit-upload") restoreDeletedRide(db, userId, id, span);
		})();
	}

	const status: ImportStatus = existing ? "updated" : "imported";

	console.log(
		`[activityImporter] ${existing ? "Re-imported" : "Imported"} ${source} activity ${sourceActivityId} → ${id}`,
	);

	// Best-effort post-import side effects.
	if (!hadRecords) {
		// Otherwise the ride's distance is already counted.
		try {
			await sideEffects.notifyWaxedChain(userId, records);
		} catch (err) {
			console.error(
				`[activityImporter] notifyWaxedChain failed for user ${userId}:`,
				err,
			);
		}
	}
	try {
		sideEffects.maybeUpdateAthleteLocation(userId);
	} catch (err) {
		console.error(
			`[activityImporter] maybeUpdateAthleteLocation failed for user ${userId}:`,
			err,
		);
	}
	// Changed data needs a new report; the old one stays until it is ready.
	try {
		sideEffects.queueAnalysis(userId, id);
	} catch (err) {
		console.error(
			`[activityImporter] queueAnalysis failed for activity ${id}:`,
			err,
		);
	}
	queueDescription(id);

	return { status, id };
}
