import { describe, expect, it } from "bun:test";
import { NetworkError, ProviderHttpError } from "./providerErrors.js";
import { importWahooWorkoutWithRetry } from "./wahooWebhookRetry.js";

const noSleep = async () => {};

describe("importWahooWorkoutWithRetry", () => {
	it("retries a missing file, an outage and a network failure", async () => {
		const outcomes = [
			async () => "pending" as const,
			async () => {
				throw new ProviderHttpError(503, "down");
			},
			async () => {
				throw new NetworkError(new Error("fetch failed"));
			},
			async () => "imported" as const,
		];
		let attempts = 0;
		const status = await importWahooWorkoutWithRetry(
			() => outcomes[attempts++](),
			noSleep,
		);
		expect(status).toBe("imported");
		expect(attempts).toBe(4);
	});

	it("does not retry a permanent failure", async () => {
		let attempts = 0;
		const run = importWahooWorkoutWithRetry(async () => {
			attempts++;
			throw new ProviderHttpError(404, "gone");
		}, noSleep);
		await expect(run).rejects.toThrow("gone");
		expect(attempts).toBe(1);
	});

	it("tries once more after the last wait, then gives up", async () => {
		let attempts = 0;
		let waits = 0;
		const status = await importWahooWorkoutWithRetry(
			async () => {
				attempts++;
				return "pending";
			},
			async () => {
				waits++;
			},
		);
		expect(status).toBe("pending");
		expect(attempts).toBe(waits + 1);
	});
});
