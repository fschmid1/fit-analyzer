import type { ImportStatus } from "./activityImporter.js";
import { isTransientProviderError } from "./providerErrors.js";

/** "pending": the workout has no downloadable FIT file yet. */
export type WahooImportStatus = ImportStatus | "pending";

/** About seven minutes in all: how long Wahoo may take to upload a FIT file. */
const RETRY_DELAYS_MS = [15_000, 30_000, 60_000, 120_000, 120_000, 60_000];

/**
 * Import the workout a webhook announced. Wahoo sends the event once, often
 * before the FIT file is there, so a missing file and a network failure, rate
 * limit or outage are all retried; giving up would lose the ride silently.
 */
export async function importWahooWorkoutWithRetry(
	importOnce: () => Promise<WahooImportStatus>,
	sleep: (ms: number) => Promise<void> = Bun.sleep,
): Promise<WahooImportStatus> {
	for (const delayMs of RETRY_DELAYS_MS) {
		let reason = "FIT file not ready";
		try {
			const status = await importOnce();
			if (status !== "pending") return status;
		} catch (err) {
			if (!isTransientProviderError(err)) throw err;
			reason = (err as Error).message;
		}
		console.log(`[wahoo] ${reason}; retrying in ${delayMs / 1000}s`);
		await sleep(delayMs);
	}
	return importOnce();
}
