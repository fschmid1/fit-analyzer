import type { SettingsNotification } from "../pages/settings/settingsShared";
import type { SyncResult } from "./api";

/** What the athlete reads after a manual sync, including a partial failure. */
export function describeSyncResult(result: SyncResult): SettingsNotification {
	const counts: [number | undefined, string][] = [
		[result.imported, "imported"],
		[result.updated, "updated"],
		[result.skipped, "skipped"],
		[result.failed, "failed"],
	];
	const summary = counts
		.filter(([count]) => count)
		.map(([count, label]) => `${count} ${label}`)
		.join(", ");

	if (result.rateLimited) {
		return {
			type: "error",
			sticky: true,
			message: `The sync stopped early because of the provider's rate limit${summary ? ` (${summary})` : ""}. Sync again later to fetch the rest.`,
		};
	}
	if (result.failed) {
		return {
			type: "error",
			sticky: true,
			message: `Not every ride could be synced: ${summary}. Sync again to retry the failed ones.`,
		};
	}
	return { type: "success", message: summary || "No new rides found" };
}
