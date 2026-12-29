import { describe, expect, it } from "bun:test";
import type { IgpsportSyncResult } from "@fit-analyzer/shared";
import type { SyncResult } from "./api";
import { describeIgpsportSync, describeSyncResult } from "./syncMessage";

const result = (fields: Partial<SyncResult>) =>
	({ imported: 0, skipped: 0, ...fields }) as SyncResult;

describe("describeSyncResult", () => {
	it("reports a clean sync, also from a server without failure counts", () => {
		expect(describeSyncResult(result({ imported: 2, skipped: 1 }))).toEqual({
			type: "success",
			message: "2 imported, 1 skipped",
		});
	});

	it("reports failed rides as a problem", () => {
		const message = describeSyncResult(result({ imported: 2, failed: 3 }));
		expect(message.type).toBe("error");
		expect(message.message).toContain("2 imported, 3 failed");
	});

	it("says when the rate limit stopped the sync", () => {
		const message = describeSyncResult(result({ rateLimited: true }));
		expect(message.type).toBe("error");
		expect(message.message).toContain("rate limit");
	});
});

const mirrored = (fields: Partial<IgpsportSyncResult>): IgpsportSyncResult => ({
	created: 0,
	updated: 0,
	removed: 0,
	unchanged: 0,
	unsupported: [],
	errors: [],
	...fields,
});

describe("describeIgpsportSync", () => {
	it("counts what changed on iGPSPORT", () => {
		expect(
			describeIgpsportSync(
				mirrored({ created: 1, updated: 2, removed: 3, unchanged: 4 }),
			),
		).toEqual({
			type: "success",
			sticky: false,
			message:
				"Workouts on iGPSPORT: 1 added, 2 updated, 3 removed, 4 unchanged.",
		});
	});

	it("says when nothing is planned", () => {
		expect(describeIgpsportSync(mirrored({}))).toEqual({
			type: "success",
			sticky: false,
			message: "No structured rides planned in the next 7 days.",
		});
	});

	it("does not claim an empty plan when every upload failed", () => {
		expect(
			describeIgpsportSync(
				mirrored({ errors: ["Tempo: timeout", "Sprints: timeout"] }),
			),
		).toEqual({
			type: "error",
			sticky: true,
			message: "Failed: Tempo: timeout; Sprints: timeout",
		});
	});

	it("reports a partial failure next to what worked", () => {
		expect(
			describeIgpsportSync(
				mirrored({ created: 2, errors: ["Tempo: timeout"] }),
			),
		).toEqual({
			type: "error",
			sticky: true,
			message: "Workouts on iGPSPORT: 2 added. Failed: Tempo: timeout",
		});
	});

	it("names planned rides without usable steps", () => {
		expect(
			describeIgpsportSync(
				mirrored({ unsupported: ["Easy spin", "Group ride"] }),
			),
		).toEqual({
			type: "success",
			sticky: true,
			message:
				"Not sent to iGPSPORT, missing steps or targets it can use: Easy spin, Group ride.",
		});
	});
});
