import type { ActivityAnalysisRepo } from "./activityAnalysisRepo.js";

/**
 * What a coach run needs to know about itself while it works: the stream a
 * client can attach to, and whether a newer run has since taken its place.
 */
export interface AnalysisRunContext {
	streamId: string;
	/** False once the athlete asked for a fresh analysis while this run was going. */
	isCurrent(): boolean;
}

export interface AnalysisQueueDependencies {
	repo: ActivityAnalysisRepo;
	/**
	 * Produce the analysis for one activity. Must settle (never reject) and
	 * must record the row's outcome itself; the queue only tracks capacity.
	 */
	run: (
		userId: string,
		activityId: string,
		ctx: AnalysisRunContext,
	) => Promise<void>;
	/** Stop the stream of a superseded run. */
	cancel: (streamId: string) => void;
	/** How many analyses one athlete may have in flight at once. */
	maxPerUser?: number;
	/** How many analyses may be in flight across all athletes. */
	maxTotal?: number;
}

export type AnalysisQueue = ReturnType<typeof createAnalysisQueue>;

const DEFAULT_MAX_PER_USER = 1;
const DEFAULT_MAX_TOTAL = 3;

/**
 * Which waiting analyses the coach works on, and how many at once.
 *
 * The queue itself is persisted: an activity waiting for its analysis carries
 * `analysis_status = 'queued'`, so a restart loses nothing. Only the runs in
 * flight live here, in memory. Capacity is capped per athlete so a large
 * history import cannot monopolise the coach, and in total so the provider is
 * never asked for more than a handful of analyses at a time.
 */
export function createAnalysisQueue(deps: AnalysisQueueDependencies) {
	const maxPerUser = deps.maxPerUser ?? DEFAULT_MAX_PER_USER;
	const maxTotal = deps.maxTotal ?? DEFAULT_MAX_TOTAL;

	const inFlight = new Map<string, { userId: string; streamId: string }>();
	let pumping = false;

	function isCurrent(activityId: string, streamId: string): boolean {
		return inFlight.get(activityId)?.streamId === streamId;
	}

	function launch(userId: string, activityId: string): string {
		const streamId = crypto.randomUUID();

		// Persist before touching memory: a repository write can fail (disk
		// full, SQLITE_BUSY). If it does, this launch must neither cancel a run
		// that is already healthy nor leave an entry in `inFlight` that no
		// promise would ever release.
		deps.repo.markRunning(activityId, userId);

		const previous = inFlight.get(activityId);
		if (previous) deps.cancel(previous.streamId);

		inFlight.set(activityId, { userId, streamId });

		const ctx: AnalysisRunContext = {
			streamId,
			isCurrent: () => isCurrent(activityId, streamId),
		};
		void deps
			.run(userId, activityId, ctx)
			.catch((error) => {
				console.error(
					`[analysis-queue] Run for activity ${activityId} threw:`,
					error,
				);
			})
			.finally(() => {
				// A superseded run must not release its successor's slot.
				if (isCurrent(activityId, streamId)) inFlight.delete(activityId);
				void pump();
			});
		return streamId;
	}

	/** Start every queued analysis that fits, newest ride first. */
	async function pump(): Promise<void> {
		if (pumping) return;
		pumping = true;
		try {
			for (const row of deps.repo.listQueued()) {
				if (inFlight.has(row.id)) continue;
				if (inFlight.size >= maxTotal) break;
				if (
					[...inFlight.values()].filter((r) => r.userId === row.user_id)
						.length >= maxPerUser
				) {
					continue;
				}
				// Not awaited: the caps, not the loop, decide how many run at once.
				launch(row.user_id, row.id);
			}
		} catch (error) {
			console.error("[analysis-queue] Pump failed:", error);
		} finally {
			pumping = false;
		}
	}

	return {
		/** The run in flight for an activity, if any. */
		getInFlight(
			activityId: string,
		): { userId: string; streamId: string } | null {
			return inFlight.get(activityId) ?? null;
		},

		/**
		 * Make sure an analysis is running for an activity right now, whatever
		 * its status. The per-athlete cap governs the queue only: an explicit
		 * request from the athlete runs immediately, so a ride opened while a
		 * history import is draining does not wait behind it. Joins a run
		 * already in flight. Returns the stream a client can attach to.
		 */
		start(userId: string, activityId: string): string {
			const existing = inFlight.get(activityId);
			if (existing) return existing.streamId;
			return launch(userId, activityId);
		},

		/**
		 * Discard the analysis in flight, if any, and start over. Returns the
		 * new run's stream.
		 */
		restart(userId: string, activityId: string): string {
			return launch(userId, activityId);
		},

		/**
		 * Put an activity in line for the coach. A run already in flight read
		 * the ride before it changed, so a new one takes its place.
		 */
		enqueue(userId: string, activityId: string): void {
			if (inFlight.has(activityId)) {
				launch(userId, activityId);
				return;
			}
			deps.repo.markQueued(activityId, userId);
			void pump();
		},

		pump,
	};
}
