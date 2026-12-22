/**
 * The upper bound on one server-owned coach run. A run nobody is attached to
 * has no connection to drop and no one to notice it stalled, so every run —
 * trainer stream, Plan refresh, hidden filing call and proactive check-in —
 * shares this deadline.
 */
export const RUN_TIMEOUT_MS = 15 * 60 * 1000;

export interface RunDeadline {
	signal: AbortSignal;
	didTimeout(): boolean;
	clear(): void;
}

export function createRunDeadline(
	timeoutMs: number = RUN_TIMEOUT_MS,
	externalSignal?: AbortSignal,
): RunDeadline {
	const controller = new AbortController();
	let timedOut = false;
	const onExternalAbort = () => controller.abort();
	if (externalSignal?.aborted) controller.abort();
	else
		externalSignal?.addEventListener("abort", onExternalAbort, { once: true });
	const timer = setTimeout(() => {
		timedOut = true;
		controller.abort();
	}, timeoutMs);
	timer.unref?.();
	return {
		signal: controller.signal,
		didTimeout: () => timedOut,
		clear: () => {
			clearTimeout(timer);
			externalSignal?.removeEventListener("abort", onExternalAbort);
		},
	};
}
