import type { ActivitySummary, Interval } from "@fit-analyzer/shared";
import { describe, expect, it } from "bun:test";
import { Database } from "bun:sqlite";
import {
	createStravaDescriptionPublisher,
	type StravaDescriptionActivity,
	type StravaDescriptionPublisherDeps,
	type StravaFetch,
} from "./stravaDescriptionPublisher.js";
import { createStravaDescriptionRepo } from "./stravaDescriptionRepo.js";
import { renderDescriptionBlock } from "./stravaDescription.js";

const USER = "user-1";
const STRAVA_ID = "98765";

function summary(overrides: Partial<ActivitySummary> = {}): ActivitySummary {
	return {
		date: "2026-12-16",
		totalTimerTime: 4500,
		totalDistanceKm: 27.7,
		avgPower: 210,
		normalizedPower: 231,
		maxPower: 600,
		avgHeartRate: 152,
		maxHeartRate: 185,
		avgCadence: 88,
		normalizedCadence: 90,
		totalWork: 902_000,
		peak1minPower: 400,
		peak5minPower: 320,
		peak20minPower: 260,
		...overrides,
	};
}

function intervals(): Interval[] {
	return [0, 1, 2, 3].map((i) => ({
		index: i,
		startSeconds: i * 480,
		endSeconds: (i + 1) * 480,
		avgPower: 240,
		normalizedPower: 240,
		avgHeartRate: 155,
		avgCadence: 90,
		normalizedCadence: 92,
		duration: 480,
	}));
}

const RENDERED = renderDescriptionBlock({
	summary: summary(),
	intervals: intervals(),
	ftp: 260,
	mode: "detailed",
}).text;

interface Call {
	method: string;
	url: string;
	body: { description?: string } | null;
}

function makeFetch(handler: (call: Call) => Response | Promise<Response>): {
	fetch: StravaFetch;
	calls: Call[];
} {
	const calls: Call[] = [];
	const fetch: StravaFetch = async (url, init) => {
		const call: Call = {
			method: init?.method ?? "GET",
			url,
			body: init?.body ? JSON.parse(String(init.body)) : null,
		};
		calls.push(call);
		return handler(call);
	};
	return { fetch, calls };
}

function json(body: unknown, status = 200): Response {
	return new Response(JSON.stringify(body), {
		status,
		headers: { "Content-Type": "application/json" },
	});
}

function setup(
	options: {
		remote?: string | null;
		handler?: (call: Call) => Response | Promise<Response>;
		scope?: string;
		activities?: StravaDescriptionActivity[];
	} = {},
) {
	const db = new Database(":memory:");
	const repo = createStravaDescriptionRepo(db);
	const activities = new Map<string, StravaDescriptionActivity>();
	for (const item of options.activities ?? [activity()]) {
		activities.set(item.id, item);
	}

	let remote = options.remote ?? "";
	const { fetch, calls } = makeFetch(
		options.handler ??
			((call) => {
				if (call.method === "GET") return json({ id: 1, description: remote });
				remote = call.body?.description ?? "";
				return json({ id: 1, description: remote });
			}),
	);

	const sleeps: number[] = [];
	const deps: StravaDescriptionPublisherDeps = {
		repo,
		loadActivity: (userId, activityId) =>
			userId === USER ? (activities.get(activityId) ?? null) : null,
		getConnection: async () => ({
			accessToken: "token",
			scope: options.scope ?? "read,activity:read_all,activity:write",
		}),
		getProfile: () => ({ ftp: 260, maxHr: 185 }),
		getMode: () => "detailed",
		fetch,
		sleep: async (ms) => {
			sleeps.push(ms);
		},
		retryDelaysMs: [10, 20],
	};

	return {
		publisher: createStravaDescriptionPublisher(deps),
		repo,
		calls,
		sleeps,
		activities,
		currentRemote: () => remote,
	};
}

function activity(id = "local-1"): StravaDescriptionActivity {
	return {
		id,
		stravaActivityId: STRAVA_ID,
		summary: summary(),
		intervals: intervals(),
	};
}

describe("stravaDescriptionPublisher.publishForActivity", () => {
	it("writes the rendered block into an empty description", async () => {
		const { publisher, repo, calls } = setup();
		const result = await publisher.publishForActivity(USER, "local-1");

		expect(result.status).toBe("published");
		expect(calls.map((call) => call.method)).toEqual(["GET", "PUT"]);
		expect(calls[1].body?.description).toBe(RENDERED);
		expect(repo.get(USER, STRAVA_ID)?.status).toBe("published");
		expect(repo.get(USER, STRAVA_ID)?.publishedText).toBe(RENDERED);
		expect(repo.get(USER, STRAVA_ID)?.publishedAt).not.toBeNull();
	});

	it("returns not_linked and makes no HTTP call without a Strava id", async () => {
		const { publisher, calls } = setup({
			activities: [{ ...activity(), stravaActivityId: null }],
		});
		expect(await publisher.publishForActivity(USER, "local-1")).toEqual({
			status: "not_linked",
		});
		expect(calls).toHaveLength(0);
	});

	it("returns scope_missing without writing when the token cannot write", async () => {
		const { publisher, repo, calls } = setup({
			scope: "read,activity:read_all",
		});
		expect(await publisher.publishForActivity(USER, "local-1")).toEqual({
			status: "scope_missing",
		});
		expect(calls).toHaveLength(0);
		const state = repo.get(USER, STRAVA_ID);
		expect(state?.status).toBe("skipped");
		expect(state?.error).toBe("scope_missing");
	});

	it("re-reads an activity Strava still reports as processing before merging", async () => {
		let gets = 0;
		const { publisher, calls, sleeps } = setup({
			handler: (call) => {
				if (call.method === "PUT") return json({ id: 1 });
				gets++;
				return json({
					id: 1,
					description: "",
					resource_state: gets === 1 ? 2 : 3,
				});
			},
		});

		const result = await publisher.publishForActivity(USER, "local-1");

		expect(result.status).toBe("published");
		expect(calls.map((call) => call.method)).toEqual(["GET", "GET", "PUT"]);
		expect(sleeps).toHaveLength(1);
	});

	it("keeps uploader text and appends the block after a blank line", async () => {
		const { publisher, calls } = setup({
			remote: "MyWhoosh - Threshold 4x8min\r\nFelt strong.",
		});
		await publisher.publishForActivity(USER, "local-1");

		expect(calls[1].body?.description).toBe(
			`MyWhoosh - Threshold 4x8min\r\nFelt strong.\r\n\r\n${RENDERED}`,
		);
	});

	it("replaces its own previous block without duplicating it", async () => {
		const previous = renderDescriptionBlock({
			summary: summary({ totalWork: 800_000 }),
			intervals: intervals(),
			ftp: 260,
			mode: "detailed",
		}).text;
		const { publisher, calls, currentRemote, repo } = setup({
			remote: `Athlete note\r\n\r\n${previous}`,
		});
		repo.markPublished({
			userId: USER,
			stravaActivityId: STRAVA_ID,
			activityId: "local-1",
			renderedText: previous,
			publishedText: previous,
			renderedHash: "old",
		});

		await publisher.publishForActivity(USER, "local-1");

		const description = currentRemote();
		expect(description.match(/\[fit-analyzer\]/g)).toHaveLength(1);
		expect(description.startsWith("Athlete note\r\n\r\n")).toBe(true);
		expect(description).toBe(`Athlete note\r\n\r\n${RENDERED}`);
		expect(calls[1].body?.description).toBe(description);
	});

	it("does not overwrite a block the athlete edited", async () => {
		const edited = "[fit-analyzer]\r\nMy own words\r\n[/fit-analyzer]";
		const { publisher, repo, calls } = setup({
			remote: `${edited}\r\n\r\nAthlete note`,
		});

		// Seed a published block so the edit is detectable.
		repo.markPublished({
			userId: USER,
			stravaActivityId: STRAVA_ID,
			activityId: "local-1",
			renderedText: RENDERED,
			publishedText: RENDERED,
			renderedHash: "old",
		});

		expect(await publisher.publishForActivity(USER, "local-1")).toEqual({
			status: "athlete_edited",
			text: RENDERED,
		});
		expect(calls.map((call) => call.method)).toEqual(["GET"]);
		expect(repo.get(USER, STRAVA_ID)?.error).toBe("athlete_edited");
	});

	it("overwrites an edited block when forced", async () => {
		const { publisher, repo, calls, currentRemote } = setup({
			remote: "[fit-analyzer]\r\nMy own words\r\n[/fit-analyzer]",
		});
		repo.markPublished({
			userId: USER,
			stravaActivityId: STRAVA_ID,
			activityId: "local-1",
			renderedText: "old",
			publishedText: "old",
			renderedHash: "old",
		});

		const result = await publisher.publishForActivity(USER, "local-1", {
			force: true,
		});
		expect(result.status).toBe("published");
		expect(calls[1].method).toBe("PUT");
		expect(currentRemote()).toBe(RENDERED);
	});

	it("maps a 401 on GET to scope_missing without a PUT", async () => {
		const { publisher, repo, calls } = setup({
			handler: (call) =>
				call.method === "GET" ? json({}, 401) : json({}, 200),
		});
		expect(await publisher.publishForActivity(USER, "local-1")).toEqual({
			status: "scope_missing",
			text: RENDERED,
		});
		expect(calls.map((call) => call.method)).toEqual(["GET"]);
		expect(repo.get(USER, STRAVA_ID)?.error).toBe("scope_missing");
	});

	it("retries a 429 and then publishes", async () => {
		let attempts = 0;
		const { publisher, calls, sleeps } = setup({
			handler: (call) => {
				if (call.method === "GET" && attempts++ === 0) return json({}, 429);
				return json({ id: 1, description: "" });
			},
		});

		expect((await publisher.publishForActivity(USER, "local-1")).status).toBe(
			"published",
		);
		expect(calls.filter((call) => call.method === "GET")).toHaveLength(2);
		expect(sleeps).toEqual([10]);
	});

	it("maps a 404 to not_found", async () => {
		const { publisher } = setup({ handler: () => json({}, 404) });
		expect(await publisher.publishForActivity(USER, "local-1")).toEqual({
			status: "not_found",
		});
	});

	it("is idempotent when the render and remote block are unchanged", async () => {
		const { publisher, calls } = setup();
		expect((await publisher.publishForActivity(USER, "local-1")).status).toBe(
			"published",
		);
		expect((await publisher.publishForActivity(USER, "local-1")).status).toBe(
			"unchanged",
		);
		expect(calls.map((call) => call.method)).toEqual(["GET", "PUT", "GET"]);
	});

	it("keeps state across a re-import that replaced the local activity row", async () => {
		const { publisher, calls, activities } = setup();
		await publisher.publishForActivity(USER, "local-1");

		// The importer deletes and re-inserts the ride: new local id, same ride.
		activities.delete("local-1");
		activities.set("local-2", activity("local-2"));

		const result = await publisher.publishForActivity(USER, "local-2");
		expect(result.status).toBe("unchanged");
		expect(calls.filter((call) => call.method === "PUT")).toHaveLength(1);
	});

	it("records a failed PUT as an error state", async () => {
		const { publisher, repo } = setup({
			handler: (call) =>
				call.method === "GET"
					? json({ id: 1, description: "" })
					: json({}, 500),
		});
		const result = await publisher.publishForActivity(USER, "local-1");
		expect(result.status).toBe("error");
		expect(repo.get(USER, STRAVA_ID)?.status).toBe("error");
	});

	it("publishes athlete-edited preview text when provided", async () => {
		const { publisher, calls } = setup();
		await publisher.publishForActivity(USER, "local-1", {
			text: "[fit-analyzer]\r\nCustom\r\n[/fit-analyzer]",
		});
		expect(calls[1].body?.description).toContain("Custom");
	});
});

describe("stravaDescriptionPublisher.markPendingForActivity", () => {
	it("stores the render as pending without any HTTP call", () => {
		const { publisher, repo, calls } = setup();
		expect(publisher.markPendingForActivity(USER, "local-1")).toBe(true);

		const state = repo.get(USER, STRAVA_ID);
		expect(state?.status).toBe("pending");
		expect(state?.renderedText).toBe(RENDERED);
		expect(state?.publishedText).toBeNull();
		expect(calls).toHaveLength(0);
	});

	it("does nothing for a ride that is not linked to Strava", () => {
		const { publisher, repo, calls } = setup({
			activities: [{ ...activity(), stravaActivityId: null }],
		});
		expect(publisher.markPendingForActivity(USER, "local-1")).toBe(false);
		expect(repo.get(USER, STRAVA_ID)).toBeNull();
		expect(calls).toHaveLength(0);
	});

	it("returns false when a re-import did not change the render", () => {
		const { publisher, calls } = setup();
		expect(publisher.markPendingForActivity(USER, "local-1")).toBe(true);
		expect(publisher.markPendingForActivity(USER, "local-1")).toBe(false);
		expect(calls).toHaveLength(0);
	});
});

describe("stravaDescriptionPublisher.publishForActivity options.text", () => {
	it("refuses preview text that lost its markers", async () => {
		const { publisher, calls, repo } = setup();
		const result = await publisher.publishForActivity(USER, "local-1", {
			text: "just some text",
		});

		expect(result.status).toBe("block_incomplete");
		expect(calls).toHaveLength(0);
		expect(repo.get(USER, STRAVA_ID)).toBeNull();
	});

	it("publishes athlete edits from the preview verbatim", async () => {
		const { publisher, currentRemote } = setup();
		const edited = `${RENDERED.replace("Threshold", "Tempo")}`;
		const result = await publisher.publishForActivity(USER, "local-1", {
			text: edited,
		});

		expect(result.status).toBe("published");
		expect(currentRemote()).toBe(edited);
	});
});

describe("stravaDescriptionPublisher.previewForActivity", () => {
	it("reports link, scope, mode and the remote description", async () => {
		const { publisher } = setup({ remote: "Existing text" });
		const preview = await publisher.previewForActivity(USER, "local-1");

		expect(preview?.linked).toBe(true);
		expect(preview?.connected).toBe(true);
		expect(preview?.canWrite).toBe(true);
		expect(preview?.mode).toBe("detailed");
		expect(preview?.renderedText).toBe(RENDERED);
		expect(preview?.remoteDescription).toBe("Existing text");
	});

	it("does not call Strava when write scope is missing", async () => {
		const { publisher, calls } = setup({ scope: "read" });
		const preview = await publisher.previewForActivity(USER, "local-1");
		expect(preview?.canWrite).toBe(false);
		expect(preview?.remoteDescription).toBeNull();
		expect(calls).toHaveLength(0);
	});
});

describe("stravaDescriptionPublisher.removeForActivity", () => {
	it("removes only the managed block and clears the published state", async () => {
		const { publisher, calls, currentRemote, repo } = setup({
			remote: `Before\r\n\r\n${RENDERED}\r\n\r\nAfter`,
		});
		repo.markPublished({
			userId: USER,
			stravaActivityId: STRAVA_ID,
			activityId: "local-1",
			renderedText: RENDERED,
			publishedText: RENDERED,
			renderedHash: "h",
		});

		expect(await publisher.removeForActivity(USER, "local-1")).toEqual({
			status: "removed",
		});
		expect(calls[1].body?.description).toBe("Before\r\n\r\nAfter");
		expect(currentRemote()).toBe("Before\r\n\r\nAfter");
		expect(repo.get(USER, STRAVA_ID)?.publishedText).toBeNull();
	});

	it("does not remove a block the athlete edited", async () => {
		const { publisher, repo, calls } = setup({
			remote: "[fit-analyzer]\r\nMine\r\n[/fit-analyzer]",
		});
		repo.markPublished({
			userId: USER,
			stravaActivityId: STRAVA_ID,
			activityId: "local-1",
			renderedText: RENDERED,
			publishedText: RENDERED,
			renderedHash: "h",
		});
		expect(await publisher.removeForActivity(USER, "local-1")).toEqual({
			status: "athlete_edited",
		});
		expect(calls.map((call) => call.method)).toEqual(["GET"]);
	});
});
