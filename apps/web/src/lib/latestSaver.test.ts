import { describe, expect, it } from "bun:test";
import { createLatestSaver } from "./latestSaver";

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

describe("createLatestSaver", () => {
	it("saves an emptied list", async () => {
		const saved: number[][] = [];
		const save = createLatestSaver<number[]>(
			async (value) => {
				saved.push(value);
			},
			() => {},
		);
		save([]);
		await settle();
		expect(saved).toEqual([[]]);
	});

	it("waits for a running save, then sends only the newest edit", async () => {
		const saved: string[] = [];
		const release: (() => void)[] = [];
		const save = createLatestSaver<string>(
			(value) => {
				saved.push(value);
				return new Promise((resolve) => release.push(resolve));
			},
			() => {},
		);
		save("a");
		save("b");
		save("c");
		await settle();
		expect(saved).toEqual(["a"]);
		release[0]();
		await settle();
		expect(saved).toEqual(["a", "c"]);
	});

	it("reports a failure and keeps saving later edits", async () => {
		const results: (string | null)[] = [];
		const save = createLatestSaver<string>(
			async (value) => {
				if (value === "bad") throw new Error("offline");
			},
			(error) => results.push(error?.message ?? null),
		);
		save("bad");
		await settle();
		save("good");
		await settle();
		expect(results).toEqual(["offline", null]);
	});
});
