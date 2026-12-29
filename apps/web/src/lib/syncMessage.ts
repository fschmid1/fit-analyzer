import type { IgpsportSyncResult } from "@fit-analyzer/shared";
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

/** What the athlete reads after mirroring the planned rides to iGPSPORT. */
export function describeIgpsportSync(
	result: IgpsportSyncResult,
): SettingsNotification {
	const counts: [number, string][] = [
		[result.created, "added"],
		[result.updated, "updated"],
		[result.removed, "removed"],
		[result.unchanged, "unchanged"],
	];
	const summary = counts
		.filter(([count]) => count)
		.map(([count, label]) => `${count} ${label}`)
		.join(", ");
	const failed = result.errors.length > 0;

	const lines: string[] = [];
	if (summary) lines.push(`Workouts on iGPSPORT: ${summary}.`);
	if (result.unsupported.length > 0) {
		lines.push(
			`Not sent to iGPSPORT, missing steps or targets it can use: ${result.unsupported.join(", ")}.`,
		);
	}
	if (failed) lines.push(`Failed: ${result.errors.join("; ")}`);

	return {
		type: failed ? "error" : "success",
		sticky: failed || result.unsupported.length > 0,
		message:
			lines.join(" ") || "No structured rides planned in the next 7 days.",
	};
}
