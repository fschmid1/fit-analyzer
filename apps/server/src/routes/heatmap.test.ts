import "../lib/testAppDb.js";
import { beforeEach, expect, it } from "bun:test";
import type { HeatmapResponse } from "@fit-analyzer/shared";

const { db } = await import("../db.js");
const { api } = await import("../api.js");

const AUTH = { "x-authentik-username": "rider" };

function addRide(id: string, date: string, samples: number, hasGps: boolean) {
	const records = Array.from({ length: samples }, (_, i) => ({
		lat: hasGps ? 50 + i / 1000 : null,
		lng: hasGps ? 8 : null,
	}));
	db.run(
		`INSERT INTO activities (id, date, summary, records, laps, intervals, interval_minutes, custom_ranges, user_id)
     VALUES (?, ?, '{}', ?, '[]', '[]', '', '[]', 'rider')`,
		[id, date, JSON.stringify(records)],
	);
}

beforeEach(() => {
	db.run("DELETE FROM activities");
});

it("says where each ride with GPS begins", async () => {
	addRide("a", "2026-01-01", 11, true);
	addRide("indoor", "2026-01-02", 20, false);
	addRide("b", "2026-01-03", 6, true);

	const response = await api.request(
		"/heatmap?startDate=2026-01-01&endDate=2026-01-31",
		{ headers: AUTH },
	);
	const { points, rideStarts } = (await response.json()) as HeatmapResponse;

	expect(points).toHaveLength(5);
	expect(rideStarts).toEqual([0, 3]);
	expect(points[3]).toEqual({ lat: 50, lng: 8 });
});
