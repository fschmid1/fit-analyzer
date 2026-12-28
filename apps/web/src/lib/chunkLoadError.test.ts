import { expect, it } from "bun:test";
import { isChunkLoadError } from "./chunkLoadError";

it("recognises a failed lazy import in each browser", () => {
	for (const message of [
		"Failed to fetch dynamically imported module: https://x/a.js",
		"error loading dynamically imported module: https://x/a.js",
		"Importing a module script failed.",
		"Unable to preload CSS for /assets/a.css",
	]) {
		expect(isChunkLoadError(new Error(message))).toBe(true);
	}
	expect(isChunkLoadError(new Error("x is undefined"))).toBe(false);
});
