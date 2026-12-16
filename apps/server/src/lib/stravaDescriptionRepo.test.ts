import type { Database } from "bun:sqlite";
import { describe, expect, it } from "bun:test";
import { Database as SqliteDatabase } from "bun:sqlite";
import { createStravaDescriptionRepo } from "./stravaDescriptionRepo.js";

const USER = "user-1";
const STRAVA_ID = "12345";
const ACTIVITY_ID = "local-1";

function makeRepo(): {
	db: Database;
	repo: ReturnType<typeof createStravaDescriptionRepo>;
} {
	const db = new SqliteDatabase(":memory:");
	return { db, repo: createStravaDescriptionRepo(db) };
}

describe("stravaDescriptionRepo", () => {
	it("starts empty and stores a pending render without losing the published block", () => {
		const { repo } = makeRepo();
		expect(repo.get(USER, STRAVA_ID)).toBeNull();

		repo.markPublished({
			userId: USER,
			stravaActivityId: STRAVA_ID,
			activityId: ACTIVITY_ID,
			renderedText: "old block",
			publishedText: "old block",
			renderedHash: "h1",
		});

		repo.markPending({
			userId: USER,
			stravaActivityId: STRAVA_ID,
			activityId: "local-2",
			renderedText: "new block",
			renderedHash: "h2",
		});

		const row = repo.get(USER, STRAVA_ID);
		expect(row?.status).toBe("pending");
		expect(row?.activityId).toBe("local-2");
		expect(row?.renderedText).toBe("new block");
		// The old published block is what the next merge replaces.
		expect(row?.publishedText).toBe("old block");
		expect(repo.listPending()).toEqual([
			{ userId: USER, stravaActivityId: STRAVA_ID, activityId: "local-2" },
		]);
	});

	it("records a published block", () => {
		const { repo } = makeRepo();
		repo.markPublished({
			userId: USER,
			stravaActivityId: STRAVA_ID,
			activityId: ACTIVITY_ID,
			renderedText: "block",
			publishedText: "block",
			renderedHash: "h",
		});

		const row = repo.get(USER, STRAVA_ID);
		expect(row?.status).toBe("published");
		expect(row?.publishedText).toBe("block");
		expect(row?.publishedAt).not.toBeNull();
		expect(repo.get("other-user", STRAVA_ID)).toBeNull();
	});

	it("records skips and errors without forgetting what was published", () => {
		const { repo } = makeRepo();
		repo.markPublished({
			userId: USER,
			stravaActivityId: STRAVA_ID,
			activityId: ACTIVITY_ID,
			renderedText: "block",
			publishedText: "block",
			renderedHash: "h",
		});

		repo.markSkipped({
			userId: USER,
			stravaActivityId: STRAVA_ID,
			activityId: ACTIVITY_ID,
			reason: "athlete_edited",
		});
		expect(repo.get(USER, STRAVA_ID)?.status).toBe("skipped");
		expect(repo.get(USER, STRAVA_ID)?.error).toBe("athlete_edited");
		expect(repo.get(USER, STRAVA_ID)?.publishedText).toBe("block");

		repo.markError({
			userId: USER,
			stravaActivityId: STRAVA_ID,
			activityId: ACTIVITY_ID,
			error: "429",
		});
		expect(repo.get(USER, STRAVA_ID)?.status).toBe("error");
		expect(repo.get(USER, STRAVA_ID)?.error).toBe("429");
	});

	it("clears the published block when the athlete removes it", () => {
		const { repo } = makeRepo();
		repo.markPublished({
			userId: USER,
			stravaActivityId: STRAVA_ID,
			activityId: ACTIVITY_ID,
			renderedText: "block",
			publishedText: "block",
			renderedHash: "h",
		});
		repo.markSkipped({
			userId: USER,
			stravaActivityId: STRAVA_ID,
			activityId: ACTIVITY_ID,
			reason: "removed",
			clearPublished: true,
		});

		const row = repo.get(USER, STRAVA_ID);
		expect(row?.status).toBe("skipped");
		expect(row?.publishedText).toBeNull();
		expect(row?.publishedAt).toBeNull();
		expect(row?.error).toBe("removed");
	});

	it("clears every pending row for a user when they turn auto off", () => {
		const { repo } = makeRepo();
		for (const stravaId of ["1", "2"]) {
			repo.markPending({
				userId: USER,
				stravaActivityId: stravaId,
				activityId: `local-${stravaId}`,
				renderedText: "block",
				renderedHash: "h",
			});
		}
		repo.markPending({
			userId: "user-2",
			stravaActivityId: "3",
			activityId: "local-3",
			renderedText: "block",
			renderedHash: "h",
		});

		expect(repo.clearPendingForUser(USER)).toBe(2);
		expect(repo.listPending()).toEqual([
			{ userId: "user-2", stravaActivityId: "3", activityId: "local-3" },
		]);
	});

	it("keeps one row per Strava activity across users", () => {
		const { repo } = makeRepo();
		for (const userId of [USER, "user-2"]) {
			repo.markPending({
				userId,
				stravaActivityId: STRAVA_ID,
				activityId: `local-${userId}`,
				renderedText: "block",
				renderedHash: "h",
			});
		}
		expect(repo.get(USER, STRAVA_ID)?.activityId).toBe(`local-${USER}`);
		expect(repo.get("user-2", STRAVA_ID)?.activityId).toBe("local-user-2");
	});
});
