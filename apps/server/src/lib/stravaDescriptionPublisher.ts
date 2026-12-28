import type {
	ActivitySummary,
	Interval,
	StravaActivityCandidate,
	StravaDescriptionActionResult,
	StravaDescriptionMode,
	StravaDescriptionPreview,
	StravaDescriptionState,
} from "@fit-analyzer/shared";
import { db } from "../db.js";
import {
	hasStravaWriteScope,
	stravaFlow,
	stravaTokenStore,
} from "./stravaConnection.js";
import {
	hashDescription,
	hasAnyMarker,
	isAthleteEdited,
	mergeDescription,
	normalizeLineEndings,
	removeDescriptionBlock,
	renderDescriptionBlock,
} from "./stravaDescription.js";
import {
	type StravaDescriptionKey,
	type StravaDescriptionRepo,
	stravaDescriptionRepo,
} from "./stravaDescriptionRepo.js";
import { SAME_RIDE_START_TOLERANCE_MS } from "./sameRide.js";
import { matchStravaActivity } from "./stravaActivityMatcher.js";
import { getPlannedFocusForRide } from "./stravaDescriptionPlan.js";
import { getStravaAutoDescription } from "./stravaDescriptionSettings.js";

/**
 * Publish the managed description block to one Strava activity.
 *
 * Read-modify-write: GET the current description, merge our block into it,
 * PUT the result. The merge never deletes athlete or uploader text, and a
 * block the athlete edited is left alone unless the caller forces it.
 *
 * The publisher records every outcome in the sync table and never throws into
 * the import path: a failed description must not fail the ride import. The
 * `StravaFetch` and `sleep` seams exist so tests run without HTTP or timers.
 */

const API_BASE = "https://www.strava.com/api/v3";

/** Strava's detail resource states: 2 is a summary, 3 a full activity. */
const RESOURCE_STATE_DETAILED = 3;

export type StravaFetch = (
	url: string,
	init?: RequestInit,
) => Promise<Response>;

export interface StravaDescriptionActivity {
	id: string;
	stravaActivityId: string | null;
	summary: ActivitySummary;
	intervals: Interval[];
	/**
	 * ISO instant of the ride's first record. Used to find the matching Strava
	 * activity when the ride was not imported from Strava.
	 */
	startTime: string | null;
}

export interface StravaConnectionInfo {
	accessToken: string;
	scope: string;
}

export interface StravaDescriptionPublisherDeps {
	repo: StravaDescriptionRepo;
	loadActivity(
		userId: string,
		activityId: string,
	): StravaDescriptionActivity | null;
	getConnection(userId: string): Promise<StravaConnectionInfo | null>;
	/**
	 * The planned session's title, when this ride executed a plan workout. The
	 * plan names the session; without it the label describes the ride itself.
	 */
	getPlannedFocus?(
		userId: string,
		startTime: string | null,
	): Promise<string | null>;
	getMode(userId: string): StravaDescriptionMode;
	fetch: StravaFetch;
	sleep(ms: number): Promise<void>;
	/**
	 * Persist a Strava activity id discovered by matching, so later publishes
	 * see the link without asking Strava again.
	 */
	linkActivity(
		userId: string,
		activityId: string,
		stravaActivityId: string,
	): void;
	/** Drop a link that points at a different ride, so a match can replace it. */
	unlinkActivity(userId: string, activityId: string): void;
	/** Delays before retrying a network / 429 / 5xx response. */
	retryDelaysMs?: number[];
	/** Wait before re-reading an activity Strava still reports as processing. */
	processingRetryMs?: number;
}

export interface StravaDescriptionPublishResult {
	status: StravaDescriptionActionResult;
	text?: string;
	error?: string;
}

export interface StravaDescriptionPublishOptions {
	/** Use the athlete's edited text from the preview instead of a fresh render. */
	text?: string;
	/** Overwrite a block the athlete edited. */
	force?: boolean;
}

interface StravaRemoteActivity {
	id: number;
	name?: string | null;
	description?: string | null;
	resource_state?: number;
	start_date?: string | null;
}

/** What every recorded outcome needs: the row key and the text we rendered. */
interface RecordContext {
	key: StravaDescriptionKey;
	renderedText?: string;
	renderedHash?: string;
}

type RemoteRead =
	| { ok: true; description: string; startDate: string | null }
	| { ok: false; result: StravaDescriptionPublishResult };

// ─── Default dependencies ────────────────────────────────────────────────────

const getActivityStmt = db.prepare<
	{
		id: string;
		strava_activity_id: string | null;
		summary: string;
		intervals: string;
		startTime: string | null;
	},
	[string, string]
>(
	`SELECT id, strava_activity_id, summary, intervals,
	        json_extract(records, '$[0].timestamp') as startTime
	   FROM activities WHERE id = ? AND user_id = ?`,
);

const linkActivityStmt = db.prepare(
	`UPDATE activities SET strava_activity_id = ?
	  WHERE id = ? AND user_id = ? AND strava_activity_id IS NULL`,
);

const unlinkActivityStmt = db.prepare(
	`UPDATE activities SET strava_activity_id = NULL
	  WHERE id = ? AND user_id = ?`,
);

function loadActivityDefault(
	userId: string,
	activityId: string,
): StravaDescriptionActivity | null {
	const row = getActivityStmt.get(activityId, userId);
	if (!row) return null;

	let summary: ActivitySummary;
	let intervals: Interval[];
	try {
		summary = JSON.parse(row.summary) as ActivitySummary;
		intervals = JSON.parse(row.intervals || "[]") as Interval[];
	} catch {
		return null;
	}

	return {
		id: row.id,
		stravaActivityId: row.strava_activity_id,
		summary,
		intervals,
		startTime: row.startTime ?? null,
	};
}

async function getConnectionDefault(
	userId: string,
): Promise<StravaConnectionInfo | null> {
	const token = stravaTokenStore.get(userId);
	if (!token) return null;
	const accessToken = await stravaFlow.getValidToken(userId);
	return { accessToken, scope: token.scope };
}

function defaultSleep(ms: number): Promise<void> {
	return new Promise((resolve) => setTimeout(resolve, ms));
}

// ─── Factory ─────────────────────────────────────────────────────────────────

export type StravaDescriptionPublisher = ReturnType<
	typeof createStravaDescriptionPublisher
>;

export function createStravaDescriptionPublisher(
	deps: StravaDescriptionPublisherDeps,
) {
	const retryDelaysMs = deps.retryDelaysMs ?? [1_000, 3_000];
	const processingRetryMs = deps.processingRetryMs ?? 3_000;

	function render(
		userId: string,
		activity: StravaDescriptionActivity,
		mode: StravaDescriptionMode,
		plannedFocus: string | null = null,
	) {
		return renderDescriptionBlock({
			summary: activity.summary,
			intervals: activity.intervals,
			plannedFocus,
			mode: mode === "compact" ? "compact" : "detailed",
		});
	}

	/**
	 * The plan label for a ride. Never throws and never blocks the render for
	 * long: a missing plan just means the label describes the ride instead.
	 */
	async function plannedFocusFor(
		userId: string,
		activity: StravaDescriptionActivity,
	): Promise<string | null> {
		if (!deps.getPlannedFocus) return null;
		try {
			return await deps.getPlannedFocus(userId, activity.startTime);
		} catch (error) {
			console.warn("[strava-description] Could not read the plan:", error);
			return null;
		}
	}

	function recordSkip(ctx: RecordContext, reason: string): void {
		deps.repo.markSkipped({
			...ctx.key,
			reason,
			renderedText: ctx.renderedText,
			renderedHash: ctx.renderedHash,
		});
	}

	function recordError(
		ctx: RecordContext,
		error: unknown,
	): StravaDescriptionPublishResult {
		const message = error instanceof Error ? error.message : String(error);
		deps.repo.markError({
			...ctx.key,
			error: message,
			renderedText: ctx.renderedText,
			renderedHash: ctx.renderedHash,
		});
		return { status: "error", error: message };
	}

	/**
	 * The local half of the state: stored sync row plus a fresh render. Takes
	 * the already-parsed activity so `GET /activities/:id` does not re-read it.
	 */
	function stateFor(
		userId: string,
		activity: StravaDescriptionActivity,
	): StravaDescriptionState {
		// The block is rendered even for a ride we have not linked yet: the page
		// can preview it, and the publish step resolves the Strava side.
		const rendered = render(userId, activity, deps.getMode(userId)).text;
		const row = activity.stravaActivityId
			? deps.repo.get(userId, activity.stravaActivityId)
			: null;

		return {
			linked: Boolean(activity.stravaActivityId),
			status: row?.status ?? "idle",
			renderedText: rendered ?? row?.renderedText ?? null,
			publishedText: row?.publishedText ?? null,
			publishedAt: row?.publishedAt ?? null,
			error: row?.error ?? null,
		};
	}

	/**
	 * Record the render as waiting, before the debounced publish runs. This is
	 * what lets the startup sweep recover a publish lost to a restart.
	 *
	 * Returns null when the activity is gone. A ride Strava has not been linked
	 * to yet cannot own a sync row, so it reports `linked: false` and the caller
	 * still enqueues: the publish resolves the Strava side first. Such a ride is
	 * also not recovered by the startup sweep — losing that publish costs the
	 * athlete a manual publish from the activity page.
	 */
	function markPendingForActivity(
		userId: string,
		activityId: string,
	): { linked: boolean; changed: boolean } | null {
		const activity = deps.loadActivity(userId, activityId);
		if (!activity) return null;
		if (!activity.stravaActivityId) {
			return { linked: false, changed: false };
		}
		const rendered = render(userId, activity, deps.getMode(userId)).text;
		const renderedHash = hashDescription(rendered);
		const previous = deps.repo.get(userId, activity.stravaActivityId);
		if (previous?.renderedHash === renderedHash) {
			return { linked: true, changed: false };
		}
		deps.repo.markPending({
			userId,
			stravaActivityId: activity.stravaActivityId,
			activityId: activity.id,
			renderedText: rendered,
			renderedHash,
		});
		return { linked: true, changed: true };
	}

	async function requestWithRetry(
		url: string,
		init: RequestInit,
	): Promise<Response> {
		for (let attempt = 0; ; attempt++) {
			try {
				const response = await deps.fetch(url, init);
				if (
					(response.status === 429 || response.status >= 500) &&
					attempt < retryDelaysMs.length
				) {
					await deps.sleep(retryDelaysMs[attempt]);
					continue;
				}
				return response;
			} catch (error) {
				if (attempt < retryDelaysMs.length) {
					await deps.sleep(retryDelaysMs[attempt]);
					continue;
				}
				throw error;
			}
		}
	}

	function fetchRemote(
		connection: StravaConnectionInfo,
		stravaActivityId: string,
	): Promise<Response> {
		return requestWithRetry(`${API_BASE}/activities/${stravaActivityId}`, {
			headers: { Authorization: `Bearer ${connection.accessToken}` },
		});
	}

	function putDescription(
		connection: StravaConnectionInfo,
		stravaActivityId: string,
		description: string,
	): Promise<Response> {
		return requestWithRetry(`${API_BASE}/activities/${stravaActivityId}`, {
			method: "PUT",
			headers: {
				Authorization: `Bearer ${connection.accessToken}`,
				"Content-Type": "application/json",
			},
			body: JSON.stringify({ description }),
		});
	}

	/**
	 * The Strava activity that is this ride.
	 *
	 * A ride that was not imported from Strava still exists there when the
	 * athlete uploaded it from a head unit or MyWhoosh. We look the athlete's
	 * activity list up around the ride's start and match on the start instant,
	 * then remember the link so the next publish skips the lookup.
	 *
	 * Returns a result instead of an id when the lookup itself failed, so the
	 * caller can report a reconnect prompt rather than "not on Strava".
	 *
	 * Nothing is recorded on a failed lookup: a sync row needs the Strava id
	 * this lookup is still looking for. The caller reports the failure and the
	 * athlete can try again.
	 */
	async function resolveStravaActivityId(
		connection: StravaConnectionInfo,
		userId: string,
		activity: StravaDescriptionActivity,
	): Promise<
		{ id: string; stored: boolean } | { result: StravaDescriptionPublishResult }
	> {
		if (activity.stravaActivityId) {
			return { id: activity.stravaActivityId, stored: true };
		}
		if (!activity.startTime) return { result: { status: "not_linked" } };

		const start = Date.parse(activity.startTime);
		if (!Number.isFinite(start)) return { result: { status: "not_linked" } };

		// The match is the start instant itself, so an hour each way is plenty;
		// a wider window only drags unrelated rides into the comparison.
		const after = Math.floor(start / 1000) - 60 * 60;
		const before = Math.floor(start / 1000) + 60 * 60;
		const url = `${API_BASE}/athlete/activities?after=${after}&before=${before}&per_page=50`;

		let response: Response;
		try {
			response = await requestWithRetry(url, {
				headers: { Authorization: `Bearer ${connection.accessToken}` },
			});
		} catch (error) {
			return {
				result: {
					status: "error",
					error: error instanceof Error ? error.message : "Lookup failed",
				},
			};
		}

		if (response.status === 401 || response.status === 403) {
			return { result: { status: "scope_missing" } };
		}
		if (!response.ok) {
			return {
				result: {
					status: "error",
					error: `Strava API error: ${response.status}`,
				},
			};
		}

		let candidates: StravaActivityCandidate[];
		try {
			candidates = (await response.json()) as StravaActivityCandidate[];
		} catch (error) {
			return {
				result: {
					status: "error",
					error: error instanceof Error ? error.message : "Lookup failed",
				},
			};
		}
		if (!Array.isArray(candidates)) {
			return { result: { status: "not_linked" } };
		}

		const match = matchStravaActivity(
			{ startTime: activity.startTime },
			candidates,
		);
		if (!match) return { result: { status: "not_linked" } };

		const id = String(match.id);
		try {
			deps.linkActivity(userId, activity.id, id);
		} catch (error) {
			// A second local row may already hold this Strava id. The publish can
			// still proceed; only the shortcut on the list stays absent.
			console.warn(
				`[strava-description] Could not link ${activity.id} to ${id}:`,
				error,
			);
		}
		return { id, stored: false };
	}

	/**
	 * True when a stored link points at an activity that started at a different
	 * time, which means it is not this ride: an earlier, looser match wrote it.
	 * The importer links rides too, so its tolerance applies here.
	 * An activity without a start date cannot be judged and is trusted.
	 */
	function isDifferentRide(
		activity: StravaDescriptionActivity,
		remoteStartDate: string | null,
	): boolean {
		if (!activity.startTime || !remoteStartDate) return false;
		const local = Date.parse(activity.startTime);
		const remote = Date.parse(remoteStartDate);
		if (!Number.isFinite(local) || !Number.isFinite(remote)) return false;
		return Math.abs(remote - local) > SAME_RIDE_START_TOLERANCE_MS;
	}

	/** The result for a failed Strava response, or null when it succeeded. */
	function failureFor(
		response: Response,
		ctx: RecordContext,
		options: { clearPublishedOnNotFound?: boolean } = {},
	): StravaDescriptionPublishResult | null {
		if (response.status === 404) {
			if (options.clearPublishedOnNotFound) {
				deps.repo.markSkipped({
					...ctx.key,
					reason: "not_found",
					clearPublished: true,
				});
			} else {
				recordSkip(ctx, "not_found");
			}
			return { status: "not_found" };
		}
		if (response.status === 401 || response.status === 403) {
			recordSkip(ctx, "scope_missing");
			return { status: "scope_missing", text: ctx.renderedText };
		}
		if (!response.ok) {
			return recordError(ctx, `Strava API error: ${response.status}`);
		}
		return null;
	}

	/**
	 * Read the remote description, retrying once while Strava still labels a
	 * brand-new activity as a summary (`resource_state < 3`). Its description
	 * may not be populated yet, and merging too early would append a block the
	 * uploader is about to overwrite.
	 */
	async function readRemote(
		connection: StravaConnectionInfo,
		stravaActivityId: string,
		ctx: RecordContext,
		options: { clearPublishedOnNotFound?: boolean } = {},
	): Promise<RemoteRead> {
		let response: Response;
		try {
			response = await fetchRemote(connection, stravaActivityId);
		} catch (error) {
			return { ok: false, result: recordError(ctx, error) };
		}

		const failure = failureFor(response, ctx, options);
		if (failure) return { ok: false, result: failure };

		let remote = (await response.json()) as StravaRemoteActivity;
		if (
			remote.resource_state != null &&
			remote.resource_state < RESOURCE_STATE_DETAILED
		) {
			await deps.sleep(processingRetryMs);
			try {
				const retry = await fetchRemote(connection, stravaActivityId);
				const retryFailure = failureFor(retry, ctx, options);
				if (retryFailure) return { ok: false, result: retryFailure };
				remote = (await retry.json()) as StravaRemoteActivity;
			} catch (error) {
				return { ok: false, result: recordError(ctx, error) };
			}
		}

		return {
			ok: true,
			description: remote.description ?? "",
			startDate: remote.start_date ?? null,
		};
	}

	/** Preview: rendered block plus connection, scope and stored state. */
	async function previewForActivity(
		userId: string,
		activityId: string,
	): Promise<StravaDescriptionPreview | null> {
		const activity = deps.loadActivity(userId, activityId);
		if (!activity) return null;

		let connection: StravaConnectionInfo | null = null;
		try {
			connection = await deps.getConnection(userId);
		} catch {
			connection = null;
		}
		const canWrite = connection ? hasStravaWriteScope(connection.scope) : false;

		let remoteDescription: string | null = null;
		const stravaActivityId = activity.stravaActivityId;
		if (stravaActivityId && connection && canWrite) {
			try {
				const response = await fetchRemote(connection, stravaActivityId);
				if (response.ok) {
					const remote = (await response.json()) as StravaRemoteActivity;
					remoteDescription = remote.description ?? "";
				}
			} catch {
				// A preview must not fail because Strava is briefly unavailable.
			}
		}

		const state = stateFor(userId, activity);
		const athleteEdited =
			state.publishedText != null && remoteDescription != null
				? isAthleteEdited(remoteDescription, state.publishedText)
				: false;

		// The preview is where the athlete decides to publish, so it is worth
		// waiting for the plan: it is what names the session.
		const plannedFocus = await plannedFocusFor(userId, activity);
		const rendered = plannedFocus
			? render(userId, activity, deps.getMode(userId), plannedFocus).text
			: state.renderedText;

		return {
			...state,
			renderedText: rendered,
			athleteEdited,
			stravaActivityId,
			connected: connection != null,
			canWrite,
			mode: deps.getMode(userId),
			remoteDescription,
		};
	}

	async function publishForActivity(
		userId: string,
		activityId: string,
		options: StravaDescriptionPublishOptions = {},
	): Promise<StravaDescriptionPublishResult> {
		const activity = deps.loadActivity(userId, activityId);
		if (!activity) return { status: "not_found", error: "Activity not found" };

		// Text from the preview is already the render; only a fresh render needs
		// the plan, and it is worth waiting for because it names the session.
		let rendered = options.text?.trim();
		if (!rendered) {
			const plannedFocus = await plannedFocusFor(userId, activity);
			rendered = render(
				userId,
				activity,
				deps.getMode(userId),
				plannedFocus,
			).text;
		}
		// Text from the preview may have lost its markers; that would turn the
		// managed block into unmanaged text we can never find again.
		if (!hasAnyMarker(rendered)) return { status: "block_incomplete" };
		const renderedHash = hashDescription(rendered);

		let connection: StravaConnectionInfo | null = null;
		try {
			connection = await deps.getConnection(userId);
		} catch (error) {
			return {
				status: "error",
				error: error instanceof Error ? error.message : "Token refresh failed",
			};
		}
		if (!connection) return { status: "not_connected" };

		if (!hasStravaWriteScope(connection.scope)) {
			// Only a known Strava id can carry a sync row; an unmatched ride has
			// no place to record the skip.
			const linkedId = activity.stravaActivityId;
			if (linkedId) {
				recordSkip(
					{
						key: {
							userId,
							stravaActivityId: linkedId,
							activityId: activity.id,
						},
						renderedText: rendered,
						renderedHash,
					},
					"scope_missing",
				);
			}
			return { status: "scope_missing" };
		}

		const resolved = await resolveStravaActivityId(
			connection,
			userId,
			activity,
		);
		if ("result" in resolved) return resolved.result;

		let stravaActivityId = resolved.id;
		let key: StravaDescriptionKey = {
			userId,
			stravaActivityId,
			activityId: activity.id,
		};
		let ctx: RecordContext = { key, renderedText: rendered, renderedHash };

		let remote = await readRemote(connection, stravaActivityId, ctx);
		if (!remote.ok) return remote.result;

		// A link stored by an earlier, looser match can point at a neighbouring
		// ride. The remote start date tells us; drop the link and match again
		// rather than keep updating the wrong ride.
		if (resolved.stored && isDifferentRide(activity, remote.startDate)) {
			deps.unlinkActivity(userId, activity.id);
			const rematched = await resolveStravaActivityId(connection, userId, {
				...activity,
				stravaActivityId: null,
			});
			if ("result" in rematched) return rematched.result;

			stravaActivityId = rematched.id;
			key = { userId, stravaActivityId, activityId: activity.id };
			ctx = { key, renderedText: rendered, renderedHash };
			remote = await readRemote(connection, stravaActivityId, ctx);
			if (!remote.ok) return remote.result;
		}

		const current = remote.description;

		const state = deps.repo.get(userId, stravaActivityId);
		const unchanged =
			state?.publishedText != null &&
			state.renderedHash === renderedHash &&
			normalizeLineEndings(current).includes(
				normalizeLineEndings(state.publishedText),
			);
		if (unchanged && state?.publishedText != null) {
			deps.repo.markPublished({
				...key,
				renderedText: rendered,
				publishedText: state.publishedText,
				renderedHash,
			});
			return { status: "unchanged", text: rendered };
		}

		const merged = mergeDescription({
			current,
			lastPublished: state?.publishedText,
			rendered,
			force: options.force,
		});
		if (merged.action === "skip") {
			recordSkip(ctx, merged.reason);
			return { status: merged.reason, text: rendered };
		}

		if (normalizeLineEndings(merged.text) === normalizeLineEndings(current)) {
			deps.repo.markPublished({
				...key,
				renderedText: rendered,
				publishedText: rendered,
				renderedHash,
			});
			return { status: "unchanged", text: rendered };
		}

		let putResponse: Response;
		try {
			putResponse = await putDescription(
				connection,
				stravaActivityId,
				merged.text,
			);
		} catch (error) {
			return recordError(ctx, error);
		}
		const failure = failureFor(putResponse, ctx);
		if (failure) return failure;

		deps.repo.markPublished({
			...key,
			renderedText: rendered,
			publishedText: rendered,
			renderedHash,
		});
		return { status: "published", text: rendered };
	}

	async function removeForActivity(
		userId: string,
		activityId: string,
		options: { force?: boolean } = {},
	): Promise<StravaDescriptionPublishResult> {
		const activity = deps.loadActivity(userId, activityId);
		if (!activity) return { status: "not_found", error: "Activity not found" };

		let connection: StravaConnectionInfo | null = null;
		try {
			connection = await deps.getConnection(userId);
		} catch (error) {
			return {
				status: "error",
				error: error instanceof Error ? error.message : "Token refresh failed",
			};
		}
		if (!connection) return { status: "not_connected" };
		if (!hasStravaWriteScope(connection.scope)) {
			return { status: "scope_missing" };
		}

		// A ride deleted and imported again may have lost the stored link, so the
		// Strava side is resolved again before looking for anything to remove.
		const resolved = await resolveStravaActivityId(
			connection,
			userId,
			activity,
		);
		if ("result" in resolved) return resolved.result;

		const stravaActivityId = resolved.id;
		const key: StravaDescriptionKey = {
			userId,
			stravaActivityId,
			activityId: activity.id,
		};
		const ctx: RecordContext = { key };
		const state = deps.repo.get(userId, stravaActivityId);
		if (!state?.publishedText && !state?.renderedText) {
			return { status: "not_found" };
		}

		const remote = await readRemote(connection, stravaActivityId, ctx, {
			clearPublishedOnNotFound: true,
		});
		if (!remote.ok) return remote.result;

		const removed = removeDescriptionBlock({
			current: remote.description,
			lastPublished: state.publishedText ?? state.renderedText,
			force: options.force,
		});
		if (removed.action === "skip") {
			if (removed.reason === "not_found") {
				deps.repo.markSkipped({
					...key,
					reason: "not_found",
					clearPublished: true,
				});
			} else {
				recordSkip(ctx, removed.reason);
			}
			return { status: removed.reason };
		}

		let putResponse: Response;
		try {
			putResponse = await putDescription(
				connection,
				stravaActivityId,
				removed.text,
			);
		} catch (error) {
			return recordError(ctx, error);
		}
		const failure = failureFor(putResponse, ctx, {
			clearPublishedOnNotFound: true,
		});
		if (failure) return failure;

		deps.repo.markSkipped({
			...key,
			reason: "removed",
			clearPublished: true,
		});
		return { status: "removed" };
	}

	return {
		stateFor,
		markPendingForActivity,
		previewForActivity,
		publishForActivity,
		removeForActivity,
	};
}

export const stravaDescriptionPublisher = createStravaDescriptionPublisher({
	repo: stravaDescriptionRepo,
	loadActivity: loadActivityDefault,
	getConnection: getConnectionDefault,
	getPlannedFocus: getPlannedFocusForRide,
	getMode: getStravaAutoDescription,
	fetch: (url, init) => fetch(url, init),
	sleep: defaultSleep,
	linkActivity: (userId, activityId, stravaActivityId) => {
		linkActivityStmt.run(stravaActivityId, activityId, userId);
	},
	unlinkActivity: (userId, activityId) => {
		unlinkActivityStmt.run(activityId, userId);
	},
});
