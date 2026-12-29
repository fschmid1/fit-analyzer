import "../lib/testAppDb.js";
import { beforeEach, describe, expect, it, spyOn } from "bun:test";
import { type StoredActivity, parseFit } from "@fit-analyzer/shared";
import { toStoredRecording } from "../lib/fitImport.js";
import { encodeTestFit } from "../lib/testFit.js";
import { createTokenApp } from "../lib/tokenListener.js";

const { db } = await import("../db.js");
const { api } = await import("../api.js");
const { importActivity } = await import("../lib/activityImporter.js");

const USER = "rider";
const AUTH = { "x-authentik-username": USER };
// Old enough that the import does not queue a coach analysis.
const ride = encodeTestFit("2024-05-01T08:00:00Z");

spyOn(console, "log").mockImplementation(() => {});

function upload(body: BodyInit | null, headers: Record<string, string> = AUTH) {
	return api.request("/activities/fit", { method: "POST", headers, body });
}

async function uploadedId(response: Response): Promise<string> {
	expect(response.status).toBe(201);
	return ((await response.json()) as { id: string }).id;
}

const rows = () =>
	db
		.query("SELECT id, user_id, wahoo_activity_id FROM activities")
		.all() as Array<{
		id: string;
		user_id: string;
		wahoo_activity_id: string | null;
	}>;

beforeEach(() => {
	db.run("DELETE FROM activities");
	db.run("DELETE FROM activity_tombstones");
});

describe("POST /activities/fit", () => {
	it("stores the parsed recording", async () => {
		const id = await uploadedId(await upload(ride));

		const response = await api.request(`/activities/${id}`, { headers: AUTH });
		const stored = (await response.json()) as StoredActivity;
		const parsed = toStoredRecording(parseFit(ride));
		expect(stored.records).toEqual(parsed.records);
		expect(stored.records).toHaveLength(90);
		expect(stored.records[0]).toMatchObject({
			timestamp: "2024-05-01T08:00:00.000Z",
			power: 200,
			heartRate: 140,
			lat: 48,
			lng: 7.8,
		});
		expect(stored.laps).toEqual(parsed.laps);
		expect(stored.laps).toHaveLength(1);
		expect(stored.summary).toMatchObject({
			date: "2024-05-01",
			totalTimerTime: 90,
			avgPower: 200,
		});
	});

	it("stores every upload as its own row", async () => {
		const first = await uploadedId(await upload(ride));
		const second = await uploadedId(await upload(ride));
		expect(second).not.toBe(first);
		expect(rows()).toHaveLength(2);
	});

	it("restores a deleted ride with its provider id", async () => {
		const wahooRide = {
			source: "wahoo" as const,
			sourceActivityId: "w-1",
			userId: USER,
			...toStoredRecording(parseFit(ride)),
		};
		const imported = await importActivity(db, wahooRide);
		await api.request(`/activities/${imported.id}`, {
			method: "DELETE",
			headers: AUTH,
		});
		expect((await importActivity(db, wahooRide)).id).toBeNull();

		const id = await uploadedId(await upload(ride));

		expect(rows()).toEqual([{ id, user_id: USER, wahoo_activity_id: "w-1" }]);
		expect((await importActivity(db, wahooRide)).id).toBe(id);
	});

	it("rejects bytes that are no complete FIT file", async () => {
		for (const bytes of [
			new TextEncoder().encode("this is not a FIT file at all"),
			new Uint8Array([1]),
			new Uint8Array(ride.slice(0, ride.byteLength / 2)),
		]) {
			const response = await upload(bytes);
			expect(response.status).toBe(422);
			expect(((await response.json()) as { error: string }).error).not.toBe("");
		}
		expect(rows()).toEqual([]);
	});

	it("rejects an empty body", async () => {
		expect((await upload(null)).status).toBe(400);
		expect((await upload(new Uint8Array())).status).toBe(400);
	});

	it("rejects an oversized body, announced or streamed", async () => {
		const announced = await upload(new Uint8Array([1]), {
			...AUTH,
			"content-length": String(33 * 1024 * 1024),
		});
		expect(announced.status).toBe(413);
		expect(await announced.json()).toEqual({
			error: "FIT file too large (max 32 MB)",
		});

		const chunk = new Uint8Array(1024 * 1024);
		let sent = 0;
		const streamed = await upload(
			new ReadableStream({
				pull(controller) {
					if (sent++ < 33) controller.enqueue(chunk);
					else controller.close();
				},
			}),
		);
		expect(streamed.status).toBe(413);
	});

	it("needs an identity", async () => {
		expect((await upload(ride, {})).status).toBe(401);
		expect(rows()).toEqual([]);
	});

	it("stores an upload from the token listener for the token's user", async () => {
		const app = createTokenApp(
			{
				fetch: (request, env) => {
					const url = new URL(request.url);
					url.pathname = url.pathname.replace(/^\/api/, "");
					return api.fetch(new Request(url, request), env);
				},
			},
			async () => ({ username: "token-rider", email: "", name: "" }),
		);
		const response = await app.request("/api/activities/fit", {
			method: "POST",
			headers: { ...AUTH, authorization: "Bearer token" },
			body: ride,
		});
		await uploadedId(response);
		expect(rows().map((row) => row.user_id)).toEqual(["token-rider"]);
	});
});
