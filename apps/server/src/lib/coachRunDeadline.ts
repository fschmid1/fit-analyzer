/**
 * Upper bound on a single coach run (ADR-0008). A run nobody is watching has no
 * connection to drop and no one to notice it stalled, so it needs a deadline.
 */
export const COACH_RUN_TIMEOUT_MS = 15 * 60 * 1000;

/** The abort signal for a run that no client can stop. */
export function coachRunDeadline(): AbortSignal {
	return AbortSignal.timeout(COACH_RUN_TIMEOUT_MS);
}
