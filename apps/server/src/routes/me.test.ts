import "../lib/testAppDb.js";
import { beforeEach, describe, expect, it } from "bun:test";
import { HR_ZONE_BANDS, POWER_ZONE_BANDS } from "@fit-analyzer/shared";

const { db } = await import("../db.js");
const { me } = await import("./me.js");
const { profileChangesRepo } = await import("../lib/profileChanges.js");
const { setZonesHandler } = await import("../lib/tools/setZones.js");
const { updateProfileHandler } = await import("../lib/tools/updateProfile.js");

const USER = "user-a";

function send(method: string, path: string, body: unknown) {
	return me.request(path, {
		method,
		headers: {
			"x-authentik-username": USER,
			"content-type": "application/json",
		},
		body: JSON.stringify(body),
	});
}

beforeEach(() => {
	for (const table of [
		"user_settings",
		"athlete_zones",
		"profile_changes",
		"intervals_icu_connections",
	]) {
		db.run(`DELETE FROM ${table}`);
	}
});

describe("enabling the weekly plan refresh", () => {
	const enable = () => send("PATCH", "/settings", { planRefreshEnabled: true });

	it("needs a plan target", async () => {
		const response = await enable();
		expect(response.status).toBe(400);
		expect(((await response.json()) as { error: string }).error).toContain(
			"intervals.icu or Google Calendar",
		);
	});

	it("needs a training timezone", async () => {
		db.run(
			"INSERT INTO intervals_icu_connections (user_id, api_key, key_valid) VALUES (?, 'k', 1)",
			[USER],
		);
		const response = await enable();
		expect(response.status).toBe(400);
		expect(((await response.json()) as { error: string }).error).toContain(
			"timezone",
		);
	});

	it("works with intervals.icu alone", async () => {
		db.run(
			"INSERT INTO intervals_icu_connections (user_id, api_key, key_valid) VALUES (?, 'k', 1)",
			[USER],
		);
		await send("PATCH", "/training-timezone", { timezone: "Europe/Berlin" });
		const response = await enable();
		expect(response.status).toBe(200);
		expect(await response.json()).toMatchObject({
			planRefresh: { enabled: true },
		});
	});
});

describe("profile and zone changes", () => {
	const zone = (name: string) => ({ name, lower: 100, upper: 150 });
	const powerZone = zone(POWER_ZONE_BANDS[1].name);
	const hrZone = zone(HR_ZONE_BANDS[0].name);

	it("log only what changed, under the right author", async () => {
		await send("PATCH", "/settings", { ftp: 250, focusAreas: ["climbing"] });
		await updateProfileHandler({ ftp: 260 }, { userId: USER });

		const entries = profileChangesRepo.list(USER);
		expect(entries.find((e) => e.source === "manual")?.changes).toEqual({
			ftp: { old: null, new: 250 },
			focusAreas: { old: [], new: ["climbing"] },
		});
		expect(entries.find((e) => e.source === "update_profile")?.changes).toEqual(
			{ ftp: { old: 250, new: 260 } },
		);
	});

	it("clear one side with null and leave the omitted side alone", async () => {
		await send("PATCH", "/settings", { ftp: 200, maxHr: 190 });
		// The tool accepts sparse arrays: null keeps that zone derived.
		await setZonesHandler(
			{ powerZones: [null, powerZone], hrZones: [hrZone] },
			{ userId: USER },
		);
		const response = await send("PUT", "/zones", { powerZones: null });

		expect(await response.json()).toMatchObject({
			powerZonesOverridden: false,
			hrZonesOverridden: true,
		});
		const sources = profileChangesRepo
			.list(USER)
			.filter((e) => "powerZones" in e.changes)
			.map((e) => [e.source, "hrZones" in e.changes]);
		expect(sources).toContainEqual(["set_zones", true]);
		expect(sources).toContainEqual(["manual", false]);
	});
});
