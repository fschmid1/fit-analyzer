import { describe, expect, it } from "bun:test";
import { createSettingsSync } from "./settingsSync";

describe("createSettingsSync", () => {
	it("applies the settings a save returned", async () => {
		const applied: string[] = [];
		const sync = createSettingsSync(
			async () => "old",
			(value) => applied.push(value),
		);
		await sync.load();
		await sync.write(async () => "new");
		expect(applied).toEqual(["old", "new"]);
	});

	it("re-reads when a save overlapped the read", async () => {
		const applied: string[] = [];
		const first = Promise.withResolvers<string>();
		const reads = [first.promise, Promise.resolve("after save")];
		const sync = createSettingsSync(
			() => reads.shift() as Promise<string>,
			(value) => applied.push(value),
		);
		const loading = sync.load();
		await sync.write(async () => "saved");
		first.resolve("before save");
		await loading;
		expect(applied).toEqual(["saved", "after save"]);
	});

	it("ignores an older save that answers last", async () => {
		const applied: string[] = [];
		const slow = Promise.withResolvers<string>();
		const sync = createSettingsSync(
			async () => "",
			(value) => applied.push(value),
		);
		const older = sync.write(() => slow.promise);
		await sync.write(async () => "newer");
		slow.resolve("older");
		await older;
		expect(applied).toEqual(["newer"]);
	});

	it("keeps the current settings when a save fails", async () => {
		const applied: string[] = [];
		const sync = createSettingsSync(
			async () => "",
			(value) => applied.push(value),
		);
		const failing = sync.write(async () => {
			throw new Error("rejected");
		});
		await expect(failing).rejects.toThrow("rejected");
		expect(applied).toEqual([]);
	});
});
