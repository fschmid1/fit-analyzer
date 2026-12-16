import { Hono } from "hono";
import { db } from "../db.js";
import type {
	ActivityListItem,
	ActivitySummary,
	StoredActivity,
	StoredRecord,
	CreateActivityBody,
	StravaDescriptionActionResult,
	UpdateIntervalsBody,
	UIToolCall,
	Interval,
	StravaDescriptionStatus,
} from "@fit-analyzer/shared";
import { recomputeSummaryPeakPowers } from "../lib/tools/activityUtils.js";
import { computeDistanceKm } from "../lib/waxedChainReminders.js";
import { importActivity } from "../lib/activityImporter.js";
import { getUserId } from "../lib/getUserId.js";
import { resolveAnalysisStatus } from "../lib/activityAnalysisRepo.js";
import { stravaDescriptionPublisher } from "../lib/stravaDescriptionPublisher.js";
import { stravaDescriptionQueue } from "../lib/stravaDescriptionWiring.js";

const activities = new Hono();

// Prepared statements for performance — now scoped by user_id
// The LEFT JOIN is on the stable Strava id, so it survives a re-import that
// replaces the local activity row.
const listStmt = db.prepare(
	`SELECT a.id, a.date, a.summary, a.records,
	        a.strava_activity_id as stravaActivityId,
	        a.wahoo_activity_id as wahooActivityId,
	        a.created_at as createdAt,
	        s.status as descriptionStatus,
	        s.published_at as descriptionPublishedAt
	   FROM activities a
	   LEFT JOIN strava_description_sync s
	     ON s.user_id = a.user_id AND s.strava_activity_id = a.strava_activity_id
	  WHERE a.user_id = ?
	  ORDER BY a.date DESC, a.created_at DESC`,
);

const getStmt = db.prepare(
	`SELECT id, date, summary, records, laps, intervals, interval_minutes, custom_ranges, created_at as createdAt, analysis, analysis_tool_calls as analysisToolCalls, analysis_status as analysisStatus, analysis_error as analysisError, strava_activity_id as stravaActivityId
   FROM activities
   WHERE id = ? AND user_id = ?`,
);

const updateIntervalsStmt = db.prepare(
	"UPDATE activities SET intervals = ?, interval_minutes = ?, custom_ranges = ? WHERE id = ? AND user_id = ?",
);

const updateSummaryStmt = db.prepare(
	"UPDATE activities SET summary = ? WHERE id = ? AND user_id = ?",
);

const deleteStmt = db.prepare(
	"DELETE FROM activities WHERE id = ? AND user_id = ?",
);

type LegacyActivitySummary = Omit<ActivitySummary, "totalDistanceKm">;
type PersistedActivitySummary = ActivitySummary | LegacyActivitySummary;

function hydrateSummaryDistance(
	summary: PersistedActivitySummary,
	records?: StoredRecord[],
): { summary: ActivitySummary; repaired: boolean } {
	if ("totalDistanceKm" in summary) {
		return { summary, repaired: false };
	}

	const computedDistanceKm =
		records && records.length > 1
			? Math.round(computeDistanceKm(records) * 10) / 10
			: null;

	return {
		summary: {
			...summary,
			totalDistanceKm:
				computedDistanceKm && computedDistanceKm > 0
					? computedDistanceKm
					: null,
		},
		repaired: true,
	};
}

// GET /activities — list all activities for the current user (summary only, no records)
activities.get("/", (c) => {
	let userId: string;
	try {
		userId = getUserId(c);
	} catch {
		return c.json(
			{ error: "Unauthorized: missing X-authentik-username header" },
			401,
		);
	}

	const rows = listStmt.all(userId) as {
		id: string;
		date: string;
		summary: string;
		records: string;
		stravaActivityId: string | null;
		wahooActivityId: string | null;
		createdAt: string;
		descriptionStatus: StravaDescriptionStatus | null;
		descriptionPublishedAt: string | null;
	}[];

	const items: ActivityListItem[] = rows.map((row) => {
		const rawSummary = JSON.parse(row.summary) as ActivitySummary;
		const records = JSON.parse(row.records) as StoredRecord[];
		const { summary: hydrated, repaired } = hydrateSummaryDistance(
			rawSummary,
			records,
		);
		const summary = recomputeSummaryPeakPowers(hydrated, records);

		if (repaired) {
			updateSummaryStmt.run(JSON.stringify(summary), row.id, userId);
		}

		return {
			id: row.id,
			date: row.date,
			summary,
			createdAt: row.createdAt,
			stravaActivityId: row.stravaActivityId ?? null,
			wahooActivityId: row.wahooActivityId ?? null,
			stravaDescription: row.descriptionStatus
				? {
						status: row.descriptionStatus,
						publishedAt: row.descriptionPublishedAt,
					}
				: null,
		};
	});

	return c.json({ activities: items });
});

// GET /activities/:id — full activity with records + laps (scoped to current user)
activities.get("/:id", (c) => {
	let userId: string;
	try {
		userId = getUserId(c);
	} catch {
		return c.json(
			{ error: "Unauthorized: missing X-authentik-username header" },
			401,
		);
	}

	const { id } = c.req.param();

	const row = getStmt.get(id, userId) as {
		id: string;
		date: string;
		summary: string;
		records: string;
		laps: string;
		intervals: string;
		interval_minutes: string;
		custom_ranges: string;
		createdAt: string;
		analysis: string | null;
		analysisToolCalls: string | null;
		analysisStatus: string | null;
		analysisError: string | null;
		stravaActivityId: string | null;
	} | null;

	if (!row) {
		return c.json({ error: "Activity not found" }, 404);
	}

	const records = JSON.parse(row.records) as StoredRecord[];
	const rawSummary = JSON.parse(row.summary) as ActivitySummary;
	const { summary: hydrated, repaired } = hydrateSummaryDistance(
		rawSummary,
		records,
	);
	const summary = recomputeSummaryPeakPowers(hydrated, records);

	if (repaired) {
		updateSummaryStmt.run(JSON.stringify(summary), row.id, userId);
	}

	let analysisToolCalls: UIToolCall[] | undefined;
	if (row.analysisToolCalls) {
		try {
			const parsed = JSON.parse(row.analysisToolCalls) as unknown;
			if (Array.isArray(parsed)) {
				analysisToolCalls = parsed as UIToolCall[];
			}
		} catch {
			// Ignore malformed persisted tool calls.
		}
	}

	const analysisState = resolveAnalysisStatus({
		analysis: row.analysis,
		analysis_status: row.analysisStatus,
		analysis_error: row.analysisError,
	});

	const intervals = JSON.parse(row.intervals || "[]") as Interval[];

	const activity: StoredActivity = {
		id: row.id,
		date: row.date,
		summary,
		records,
		laps: JSON.parse(row.laps),
		intervals,
		intervalMinutes: row.interval_minutes || "",
		customRanges: JSON.parse(row.custom_ranges || "[]"),
		createdAt: row.createdAt,
		analysis: row.analysis,
		analysisToolCalls,
		analysisStatus: analysisState.status,
		analysisError: analysisState.error,
		stravaActivityId: row.stravaActivityId ?? null,
		stravaDescription: stravaDescriptionPublisher.stateFor(userId, {
			id: row.id,
			stravaActivityId: row.stravaActivityId ?? null,
			summary,
			intervals,
			startTime: records[0]?.timestamp ?? null,
		}),
	};

	return c.json(activity);
});

// GET /activities/:id/strava-description — preview the managed block
activities.get("/:id/strava-description", async (c) => {
	let userId: string;
	try {
		userId = getUserId(c);
	} catch {
		return c.json(
			{ error: "Unauthorized: missing X-authentik-username header" },
			401,
		);
	}

	const preview = await stravaDescriptionPublisher.previewForActivity(
		userId,
		c.req.param("id"),
	);
	if (!preview) return c.json({ error: "Activity not found" }, 404);
	return c.json(preview);
});

// POST /activities/:id/strava-description/publish — write the managed block
activities.post("/:id/strava-description/publish", async (c) => {
	let userId: string;
	try {
		userId = getUserId(c);
	} catch {
		return c.json(
			{ error: "Unauthorized: missing X-authentik-username header" },
			401,
		);
	}

	let body: { text?: string; force?: boolean } = {};
	try {
		body = await c.req.json();
	} catch {
		// An empty body publishes the fresh render.
	}

	// Through the queue so a manual publish cannot interleave with an automatic
	// one for the same ride. `manual` skips the auto-off guard.
	const result = await stravaDescriptionQueue.publishNow(
		userId,
		c.req.param("id"),
		{ text: body.text, force: body.force, manual: true },
	);
	return c.json(result, descriptionActionStatus(result.status));
});

// DELETE /activities/:id/strava-description — remove only our block
activities.delete("/:id/strava-description", async (c) => {
	let userId: string;
	try {
		userId = getUserId(c);
	} catch {
		return c.json(
			{ error: "Unauthorized: missing X-authentik-username header" },
			401,
		);
	}

	const result = await stravaDescriptionQueue.removeNow(
		userId,
		c.req.param("id"),
		{
			force: c.req.query("force") === "1",
		},
	);
	return c.json(result, descriptionActionStatus(result.status));
});

/** HTTP status for a description action: only transport-ish failures are errors. */
function descriptionActionStatus(
	status: StravaDescriptionActionResult,
): 200 | 404 | 409 | 502 {
	switch (status) {
		case "not_found":
		case "not_linked":
			return 404;
		case "scope_missing":
		case "not_connected":
			return 409;
		case "error":
			return 502;
		default:
			return 200;
	}
}

// POST /activities — save a new activity for the current user
activities.post("/", async (c) => {
	let userId: string;
	try {
		userId = getUserId(c);
	} catch {
		return c.json(
			{ error: "Unauthorized: missing X-authentik-username header" },
			401,
		);
	}

	const body = await c.req.json<CreateActivityBody>();

	if (!body.summary || !body.records || !body.laps) {
		return c.json(
			{ error: "Missing required fields: summary, records, laps" },
			400,
		);
	}

	// FIT uploads have no external id — generate one so the payload shape is
	// consistent with the Strava/Wahoo adapters. The importer treats fit-upload
	// as always-insert (no dedup column), so each upload creates a fresh row.
	const result = await importActivity(db, {
		source: "fit-upload",
		sourceActivityId: crypto.randomUUID(),
		records: body.records,
		summary: body.summary,
		laps: body.laps,
		userId,
	});

	// FIT uploads always insert (no dedup column), so `id` is non-null.
	const id = result.id;
	if (!id) {
		return c.json({ error: "Failed to persist activity" }, 500);
	}

	return c.json({ id }, 201);
});

// PATCH /activities/:id/intervals — update intervals for an activity (scoped to current user)
activities.patch("/:id/intervals", async (c) => {
	let userId: string;
	try {
		userId = getUserId(c);
	} catch {
		return c.json(
			{ error: "Unauthorized: missing X-authentik-username header" },
			401,
		);
	}

	const { id } = c.req.param();
	const body = await c.req.json<UpdateIntervalsBody>();

	if (!Array.isArray(body.intervals)) {
		return c.json({ error: "Missing required field: intervals" }, 400);
	}

	const result = updateIntervalsStmt.run(
		JSON.stringify(body.intervals),
		body.intervalMinutes ?? "",
		JSON.stringify(body.customRanges ?? []),
		id,
		userId,
	);

	if (result.changes === 0) {
		return c.json({ error: "Activity not found" }, 404);
	}

	return c.json({ ok: true });
});

// DELETE /activities/:id — delete an activity (scoped to current user)
activities.delete("/:id", (c) => {
	let userId: string;
	try {
		userId = getUserId(c);
	} catch {
		return c.json(
			{ error: "Unauthorized: missing X-authentik-username header" },
			401,
		);
	}

	const { id } = c.req.param();

	const result = deleteStmt.run(id, userId);

	if (result.changes === 0) {
		return c.json({ error: "Activity not found" }, 404);
	}

	return c.body(null, 204);
});

export { activities };
