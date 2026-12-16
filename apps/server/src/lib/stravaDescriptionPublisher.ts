import type {
	ActivitySummary,
	Interval,
	StravaDescriptionActionResult,
	StravaDescriptionMode,
	StravaDescriptionPreview,
	StravaDescriptionState,
} from "@fit-analyzer/shared";
import { db } from "../db.js";
import { getAthleteProfile } from "./athleteProfile.js";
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
	getProfile(userId: string): { ftp: number | null; maxHr: number | null };
	getMode(userId: string): StravaDescriptionMode;
	fetch: StravaFetch;
	sleep(ms: number): Promise<void>;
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
}

/** What every recorded outcome needs: the row key and the text we rendered. */
interface RecordContext {
	key: StravaDescriptionKey;
	renderedText?: string;
	renderedHash?: string;
}

type RemoteRead =
	| { ok: true; description: string }
	| { ok: false; result: StravaDescriptionPublishResult };

// ─── Default dependencies ────────────────────────────────────────────────────

const getActivityStmt = db.prepare<
	{
		id: string;
		strava_activity_id: string | null;
		summary: string;
		intervals: string;
	},
	[string, string]
>(
	`SELECT id, strava_activity_id, summary, intervals
	   FROM activities WHERE id = ? AND user_id = ?`,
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
	) {
		const profile = deps.getProfile(userId);
		return renderDescriptionBlock({
			summary: activity.summary,
			intervals: activity.intervals,
			ftp: profile.ftp,
			maxHr: profile.maxHr,
			mode: mode === "compact" ? "compact" : "detailed",
		});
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
		const rendered = activity.stravaActivityId
			? render(userId, activity, deps.getMode(userId)).text
			: null;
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
	 * what lets the startup sweep recover a publish lost to a restart. Returns
	 * false when the render has not changed, so a re-import does not re-publish.
	 */
	function markPendingForActivity(userId: string, activityId: string): boolean {
		const activity = deps.loadActivity(userId, activityId);
		if (!activity?.stravaActivityId) return false;
		const rendered = render(userId, activity, deps.getMode(userId)).text;
		const renderedHash = hashDescription(rendered);
		const previous = deps.repo.get(userId, activity.stravaActivityId);
		if (previous?.renderedHash === renderedHash) return false;
		deps.repo.markPending({
			userId,
			stravaActivityId: activity.stravaActivityId,
			activityId: activity.id,
			renderedText: rendered,
			renderedHash,
		});
		return true;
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

		return { ok: true, description: remote.description ?? "" };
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

		return {
			...state,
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
		const stravaActivityId = activity.stravaActivityId;
		if (!stravaActivityId) return { status: "not_linked" };

		const key: StravaDescriptionKey = {
			userId,
			stravaActivityId,
			activityId: activity.id,
		};
		const rendered =
			options.text?.trim() ||
			render(userId, activity, deps.getMode(userId)).text;
		// Text from the preview may have lost its markers; that would turn the
		// managed block into unmanaged text we can never find again.
		if (!hasAnyMarker(rendered)) return { status: "block_incomplete" };
		const ctx: RecordContext = {
			key,
			renderedText: rendered,
			renderedHash: hashDescription(rendered),
		};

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
			recordSkip(ctx, "scope_missing");
			return { status: "scope_missing" };
		}

		const remote = await readRemote(connection, stravaActivityId, ctx);
		if (!remote.ok) return remote.result;
		const current = remote.description;

		const state = deps.repo.get(userId, stravaActivityId);
		const unchanged =
			state?.publishedText != null &&
			state.renderedHash === ctx.renderedHash &&
			normalizeLineEndings(current).includes(
				normalizeLineEndings(state.publishedText),
			);
		if (unchanged && state?.publishedText != null) {
			deps.repo.markPublished({
				...key,
				renderedText: rendered,
				publishedText: state.publishedText,
				renderedHash: ctx.renderedHash ?? "",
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
				renderedHash: ctx.renderedHash ?? "",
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
			renderedHash: ctx.renderedHash ?? "",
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
		const stravaActivityId = activity.stravaActivityId;
		if (!stravaActivityId) return { status: "not_linked" };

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
			recordSkip(ctx, "scope_missing");
			return { status: "scope_missing" };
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
	getProfile: (userId) => {
		const profile = getAthleteProfile(userId);
		return { ftp: profile.ftp, maxHr: profile.maxHr };
	},
	getMode: getStravaAutoDescription,
	fetch: (url, init) => fetch(url, init),
	sleep: defaultSleep,
});
