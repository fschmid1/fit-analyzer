import { db } from "../db.js";
import {
	stravaDescriptionPublisher,
	type StravaDescriptionPublisher,
} from "./stravaDescriptionPublisher.js";
import {
	createStravaDescriptionQueue,
	type StravaDescriptionQueue,
	type StravaDescriptionQueueDeps,
} from "./stravaDescriptionQueue.js";
import { stravaDescriptionRepo } from "./stravaDescriptionRepo.js";
import { isStravaAutoDescriptionEnabled } from "./stravaDescriptionSettings.js";

/**
 * Production wiring for the Strava description queue.
 *
 * Split from the queue module so the queue itself stays timer- and HTTP-free
 * and testable: this file is the only place that reads the activities table to
 * resolve the stable Strava id, consults the athlete's opt-in mode, and starts
 * the startup sweep.
 */

const getStravaIdStmt = db.prepare<
	{ strava_activity_id: string | null },
	[string, string]
>(
	`SELECT strava_activity_id FROM activities
	  WHERE id = ? AND user_id = ?`,
);

const getLocalIdStmt = db.prepare<{ id: string }, [string, string]>(
	`SELECT id FROM activities
	  WHERE strava_activity_id = ? AND user_id = ?
	  LIMIT 1`,
);

/**
 * The stable Strava id for a local activity; null until the ride has been
 * matched to its Strava activity.
 */
export function resolveStravaActivityId(
	userId: string,
	activityId: string,
): string | null {
	const row = getStravaIdStmt.get(activityId, userId);
	return row?.strava_activity_id ?? null;
}

/** The current local row for a Strava id, after a re-import replaced it. */
export function resolveActivityId(
	userId: string,
	stravaActivityId: string,
): string | null {
	const row = getLocalIdStmt.get(stravaActivityId, userId);
	return row?.id ?? null;
}

export interface StravaDescriptionWiringDeps {
	queue: StravaDescriptionQueue;
	/**
	 * Persist the pending render so a restart can recover the publish. Null when
	 * there is no such activity; `linked` is false for a ride Strava has not
	 * been matched to yet, which is still worth publishing.
	 */
	markPending(
		userId: string,
		activityId: string,
	): { linked: boolean; changed: boolean } | null;
	/** True when the athlete opted into automatic publishing. */
	isEnabled(userId: string): boolean;
}

export function createStravaDescriptionWiring(
	deps: StravaDescriptionWiringDeps,
) {
	return {
		/**
		 * Ask the queue to publish this ride's description. A no-op for athletes
		 * who kept the feature off. Never throws: this runs inside the import
		 * path.
		 */
		enqueue(userId: string, activityId: string): void {
			try {
				if (!deps.isEnabled(userId)) return;
				const pending = deps.markPending(userId, activityId);
				if (!pending) return;
				// A linked ride whose render did not change has nothing to publish.
				// An unlinked one does: the publish first looks it up on Strava.
				if (pending.linked && !pending.changed) return;
				deps.queue.enqueue(userId, activityId);
			} catch (error) {
				console.error(
					`[strava-description] Failed to enqueue ${activityId} for user ${userId}:`,
					error,
				);
			}
		},

		/** Re-enqueue rows a restart left pending. */
		startupSweep(): number {
			try {
				return deps.queue.startupSweep();
			} catch (error) {
				console.error("[strava-description] Startup sweep failed:", error);
				return 0;
			}
		},
	};
}

export const stravaDescriptionQueueDeps: StravaDescriptionQueueDeps = {
	publisher: stravaDescriptionPublisher,
	resolveStravaActivityId,
	// A row left pending by an athlete who has since turned auto-publishing off
	// must not be published on the next start.
	listPending: () =>
		stravaDescriptionRepo
			.listPending()
			.filter((row) => isStravaAutoDescriptionEnabled(row.userId)),
	resolveActivityId,
	shouldPublish: isStravaAutoDescriptionEnabled,
	sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
};

export const stravaDescriptionQueue: StravaDescriptionQueue =
	createStravaDescriptionQueue(stravaDescriptionQueueDeps);

const wiring = createStravaDescriptionWiring({
	queue: stravaDescriptionQueue,
	markPending: (userId, activityId) =>
		stravaDescriptionPublisher.markPendingForActivity(userId, activityId),
	isEnabled: isStravaAutoDescriptionEnabled,
});

/**
 * Post-import trigger: debounce a publish for a newly imported ride.
 * Imported by the activity importer's side-effect seam.
 */
export function enqueueStravaDescription(
	userId: string,
	activityId: string,
): void {
	wiring.enqueue(userId, activityId);
}

/** Startup: re-enqueue anything left pending by a restart. */
export function startStravaDescriptionWorker(): number {
	return wiring.startupSweep();
}

export type { StravaDescriptionPublisher };
