import { beforeAll, describe, expect, it } from "bun:test";
import { tmpdir } from "node:os";
import type { HealthData } from "@fit-analyzer/shared";
import type * as HealthSourceModule from "./healthSource.js";
import { summarizeMetric, summarizeSleep } from "./healthSummary.js";

let health: typeof HealthSourceModule;

beforeAll(async () => {
	// `db` reads its path at import time.
	process.env.DB_PATH = `${tmpdir()}/health-source-test-${crypto.randomUUID()}.db`;
	health = await import("./healthSource.js");
});

const data = {} as HealthData;
const has = async () => data;
const none = async () => null;
const broken = async () => {
	throw new Error("down");
};

describe("resolveHealth", () => {
	const source = async (
		setting: string,
		openwearables: () => Promise<HealthData | null>,
		health_auto_export: () => Promise<HealthData | null>,
	) =>
		(
			await health.resolveHealth("u", setting, {
				openwearables,
				health_auto_export,
			})
		)?.source ?? null;

	it("prefers OpenWearables in auto mode and falls back when it fails", async () => {
		expect(await source("auto", has, has)).toBe("openwearables");
		expect(await source("auto", none, has)).toBe("health_auto_export");
		expect(await source("auto", broken, has)).toBe("health_auto_export");
	});

	it("prefers Health Auto Export when chosen, with OpenWearables behind it", async () => {
		expect(await source("health_auto_export", has, has)).toBe(
			"health_auto_export",
		);
		expect(await source("health_auto_export", has, broken)).toBe(
			"openwearables",
		);
	});

	it("never leaves OpenWearables when it is chosen", async () => {
		expect(await source("openwearables", broken, has)).toBeNull();
	});
});

describe("health summaries", () => {
	it("ignores missing readings and compares the latest with the mean", () => {
		expect(summarizeMetric([null, 60, 50, 0, 40], "rhr")).toEqual({
			current: 60,
			trend7d: 50,
			status: "elevated",
		});
		expect(summarizeMetric([14.26, 14.24], "respiratoryRate")).toEqual({
			current: 14.3,
			trend7d: 14.3,
			status: "normal",
		});
		expect(summarizeMetric([null], "hrv")).toBeNull();
	});

	it("averages sleep only over nights that report it", () => {
		const night = {
			date: "2026-01-02",
			durationMinutes: 465,
			quality: null,
			efficiencyPercent: 91,
			stages: {
				awakeMinutes: 10,
				lightMinutes: 200,
				deepMinutes: 80,
				remMinutes: 90,
			},
		};
		const sleep = summarizeSleep([
			night,
			{ ...night, durationMinutes: 0, efficiencyPercent: null, stages: null },
		]);
		expect(sleep).toMatchObject({
			avgDurationMinutes7d: 465,
			avgDurationFormatted7d: "7h 45m",
			avgEfficiencyPercent7d: 91,
			avgStages7d: night.stages,
		});
		expect(sleep?.recentNights[0].durationFormatted).toBe("7h 45m");
		expect(summarizeSleep([])).toBeNull();
	});
});
