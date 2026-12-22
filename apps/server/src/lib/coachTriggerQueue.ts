import type { CoachTrigger, CoachTriggerRepo } from "./coachTriggerRepo.js";
import { coachTriggerRepo } from "./coachTriggerRepo.js";
import { proactiveRunner } from "./proactiveRunner.js";

export interface CoachTriggerQueueDeps {
	triggerRepo: CoachTriggerRepo;
	run: (trigger: CoachTrigger) => Promise<void>;
	now?: () => Date;
	maxPerUser?: number;
	maxTotal?: number;
}

export type CoachTriggerQueue = ReturnType<typeof createCoachTriggerQueue>;

/**
 * Persisted queue and worker for proactive coach triggers, mirroring the
 * activity-analysis queue: at most one in flight per athlete and two in total,
 * oldest due pending trigger first. Retries are scheduled via next_attempt_at
 * by the runner, so the scheduler pump wakes them up without a new enqueue.
 */
export function createCoachTriggerQueue(deps: CoachTriggerQueueDeps) {
	const maxPerUser = deps.maxPerUser ?? 1;
	const maxTotal = deps.maxTotal ?? 2;
	const inFlight = new Map<string, { userId: string }>();
	let pumping = false;

	async function pump(): Promise<void> {
		if (pumping) return;
		pumping = true;
		try {
			const nowIso = (deps.now?.() ?? new Date()).toISOString();
			for (const due of deps.triggerRepo.listDue(nowIso)) {
				if (inFlight.has(due.id)) continue;
				if (inFlight.size >= maxTotal) break;
				const userInFlight = [...inFlight.values()].filter(
					(entry) => entry.userId === due.userId,
				).length;
				if (userInFlight >= maxPerUser) continue;
				const claimed = deps.triggerRepo.claim(due.id, nowIso);
				if (!claimed) continue;
				inFlight.set(claimed.id, { userId: claimed.userId });
				void deps
					.run(claimed)
					.catch((error) => {
						console.error(
							`[proactive] Queue run for trigger ${claimed.id} threw:`,
							error,
						);
						try {
							deps.triggerRepo.markFailed(
								claimed.id,
								`unexpected_error: ${
									error instanceof Error ? error.message : String(error)
								}`,
							);
						} catch (markError) {
							console.error(
								"[proactive] Failed to mark queue trigger failed:",
								markError,
							);
						}
					})
					.finally(() => {
						inFlight.delete(claimed.id);
						void pump();
					});
			}
		} catch (error) {
			console.error("[proactive] Queue pump failed:", error);
		} finally {
			pumping = false;
		}
	}

	return {
		pump,
		getInFlightCount(): number {
			return inFlight.size;
		},
	};
}

export const coachTriggerQueue = createCoachTriggerQueue({
	triggerRepo: coachTriggerRepo,
	run: proactiveRunner.runTrigger,
});
