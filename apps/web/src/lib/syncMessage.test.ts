import { describe, expect, it } from "bun:test";
import type { SyncResult } from "./api";
import { describeSyncResult } from "./syncMessage";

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
