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
		plannedFocus?: string | null;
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
	const linked: { activityId: string; stravaActivityId: string }[] = [];
	const unlinked: string[] = [];
	const deps: StravaDescriptionPublisherDeps = {
		repo,
		loadActivity: (userId, activityId) =>
			userId === USER ? (activities.get(activityId) ?? null) : null,
		getConnection: async () => ({
			accessToken: "token",
			scope: options.scope ?? "read,activity:read_all,activity:write",
		}),
		getPlannedFocus: async () => options.plannedFocus ?? null,
		getMode: () => "detailed",
		fetch,
		sleep: async (ms) => {
			sleeps.push(ms);
		},
		linkActivity: (userId, activityId, stravaActivityId) => {
			linked.push({ activityId, stravaActivityId });
			const stored = activities.get(activityId);
			if (stored && userId === USER) {
				activities.set(activityId, { ...stored, stravaActivityId });
			}
		},
		unlinkActivity: (userId, activityId) => {
			unlinked.push(activityId);
			const stored = activities.get(activityId);
			if (stored && userId === USER) {
				activities.set(activityId, { ...stored, stravaActivityId: null });
			}
		},
		retryDelaysMs: [10, 20],
	};

	return {
		publisher: createStravaDescriptionPublisher(deps),
		repo,
		calls,
		sleeps,
		linked,
		unlinked,
		activities,
		currentRemote: () => remote,
	};
}

const START_TIME = "2026-12-16T09:00:00.000Z";

function activity(id = "local-1"): StravaDescriptionActivity {
	return {
		id,
		stravaActivityId: STRAVA_ID,
		summary: summary(),
		intervals: intervals(),
		startTime: START_TIME,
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

	it("names a planned ride after the plan instead of guessing a zone", async () => {
		const { publisher, calls } = setup({ plannedFocus: "Sweet Spot 3×12" });
		await publisher.publishForActivity(USER, "local-1");

		const description = calls[1].body?.description ?? "";
		expect(description).toContain("Sweet Spot 3×12");
		expect(description).not.toContain("4×8 min");
	});

	it("returns not_linked when no Strava activity matches the ride", async () => {
		const { publisher, calls, linked } = setup({
			activities: [{ ...activity(), stravaActivityId: null }],
			handler: () => json([]),
		});
		expect(await publisher.publishForActivity(USER, "local-1")).toEqual({
			status: "not_linked",
		});
		expect(calls).toHaveLength(1);
		expect(calls[0].url).toContain("/athlete/activities?");
		expect(linked).toHaveLength(0);
	});

	it("matches a ride that was not imported from Strava and remembers the link", async () => {
		const { publisher, repo, calls, linked } = setup({
			activities: [{ ...activity(), stravaActivityId: null }],
			handler: (call) => {
				if (call.url.includes("/athlete/activities")) {
					return json([
						{
							id: Number(STRAVA_ID),
							start_date: START_TIME,
							type: "Ride",
						},
					]);
				}
				if (call.method === "GET") return json({ id: 1, description: "" });
				return json({ id: 1, description: call.body?.description ?? "" });
			},
		});
		const result = await publisher.publishForActivity(USER, "local-1");

		expect(result.status).toBe("published");
		expect(calls.map((call) => call.method)).toEqual(["GET", "GET", "PUT"]);
		expect(calls[0].url).toContain("/athlete/activities?");
		expect(calls[2].url).toContain(`/activities/${STRAVA_ID}`);
		expect(linked).toEqual([
			{ activityId: "local-1", stravaActivityId: STRAVA_ID },
		]);
		expect(repo.get(USER, STRAVA_ID)?.status).toBe("published");
	});

	it("drops a stored link that points at a different ride", async () => {
		const { publisher, calls, unlinked } = setup({
			handler: (call) => {
				if (call.url.includes("/athlete/activities")) return json([]);
				return json({
					id: 1,
					description: "",
					start_date: "2026-12-16T10:00:00.000Z",
				});
			},
		});
		expect(await publisher.publishForActivity(USER, "local-1")).toEqual({
			status: "not_linked",
		});
		expect(unlinked).toEqual(["local-1"]);
		expect(calls.some((call) => call.method === "PUT")).toBe(false);
	});

	it("keeps a link whose start is within the importer's tolerance", async () => {
		const { publisher, unlinked } = setup({
			handler: () =>
				json({
					id: 1,
					description: "",
					start_date: "2026-12-16T09:01:30.000Z",
				}),
		});
		const result = await publisher.publishForActivity(USER, "local-1");
		expect(result.status).toBe("published");
		expect(unlinked).toEqual([]);
	});

	it("replaces a stale link with the ride that matches", async () => {
		const { publisher, calls, unlinked, linked, repo } = setup({
			handler: (call) => {
				if (call.url.includes("/athlete/activities")) {
					return json([{ id: 555, start_date: START_TIME, type: "Ride" }]);
				}
				if (call.url.includes("/activities/555")) {
					if (call.method === "PUT") {
						return json({ id: 555, description: call.body?.description });
					}
					return json({ id: 555, description: "", start_date: START_TIME });
				}
				// The stored link: a ride that started an hour later.
				return json({
					id: Number(STRAVA_ID),
					description: "",
					start_date: "2026-12-16T10:00:00.000Z",
				});
			},
		});
		const result = await publisher.publishForActivity(USER, "local-1");

		expect(result.status).toBe("published");
		expect(unlinked).toEqual(["local-1"]);
		expect(linked).toEqual([
			{ activityId: "local-1", stravaActivityId: "555" },
		]);
		expect(calls.at(-1)?.url).toContain("/activities/555");
		expect(repo.get(USER, "555")?.status).toBe("published");
	});

	it("records nothing when the Strava lookup fails", async () => {
		const { publisher, repo } = setup({
			activities: [{ ...activity(), stravaActivityId: null }],
			handler: () => json({}, 500),
		});
		expect(await publisher.publishForActivity(USER, "local-1")).toEqual({
			status: "error",
			error: "Strava API error: 500",
		});
		expect(repo.get(USER, "")).toBeNull();
		expect(repo.listPending()).toHaveLength(0);
	});

	it("reports scope_missing when the lookup is refused", async () => {
		const { publisher, repo } = setup({
			activities: [{ ...activity(), stravaActivityId: null }],
			handler: () => json({}, 401),
		});
		expect(await publisher.publishForActivity(USER, "local-1")).toEqual({
			status: "scope_missing",
		});
		expect(repo.listPending()).toHaveLength(0);
	});

	it("does not publish when the ride start time is unknown", async () => {
		const { publisher, calls } = setup({
			activities: [{ ...activity(), stravaActivityId: null, startTime: null }],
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

	it("keeps state when the ride is restored under a new local id", async () => {
		const { publisher, calls, activities } = setup();
		await publisher.publishForActivity(USER, "local-1");

		// Deleted here and restored by a FIT upload: new local id, same ride.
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
		expect(publisher.markPendingForActivity(USER, "local-1")).toEqual({
			linked: true,
			changed: true,
		});

		const state = repo.get(USER, STRAVA_ID);
		expect(state?.status).toBe("pending");
		expect(state?.renderedText).toBe(RENDERED);
		expect(state?.publishedText).toBeNull();
		expect(calls).toHaveLength(0);
	});

	it("cannot persist state for a ride Strava has not been matched to yet", () => {
		const { publisher, repo, calls } = setup({
			activities: [{ ...activity(), stravaActivityId: null }],
		});
		expect(publisher.markPendingForActivity(USER, "local-1")).toEqual({
			linked: false,
			changed: false,
		});
		expect(repo.get(USER, STRAVA_ID)).toBeNull();
		expect(calls).toHaveLength(0);
	});

	it("reports no change when a re-import produces the same render", () => {
		const { publisher, calls } = setup();
		expect(publisher.markPendingForActivity(USER, "local-1")).toEqual({
			linked: true,
			changed: true,
		});
		expect(publisher.markPendingForActivity(USER, "local-1")).toEqual({
			linked: true,
			changed: false,
		});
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
