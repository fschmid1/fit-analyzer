import {
	AVAILABLE_MODELS,
	type ActivityListItem,
	type ActivityStats,
	type AnalysisStatus,
	type AppendTrainerMessagesBody,
	type AthleteProfile,
	type CoachCheckin,
	type CoachCheckinsResponse,
	type CoachModelSettings,
	type CheckinKind,
	type CoachVerbosity,
	type ConnectIgpsportBody,
	type ConnectIntervalsIcuBody,
	type CrossTrainingSession,
	type GoogleCalendarStatus,
	type IgpsportStatus,
	type IgpsportSyncResult,
	type IntervalsIcuStatus,
	type HealthData,
	type HealthHistoryEntry,
	type HeatmapResponse,
	type HealthAutoExportSettings,
	type HealthSource,
	type Interval,
	type ModelEntry,
	type OpenwearablesSettings,
	type ParsedActivity,
	type PlanRefreshLogEntry,
	type PlanRefreshLogResponse,
	type PlanRefreshSettings,
	type ProactiveSettings,
	type UpdateProactiveSettingsBody,
	type ProfileChangeEntry,
	type TrainingNote,
	type TrainingNotesResponse,
	type CreateTrainingNoteBody,
	type UpdateTrainingNoteBody,
	type StravaClubEvent,
	type StravaDescriptionMode,
	type StravaDescriptionPreview,
	type StravaDescriptionPublishResponse,
	type StravaDescriptionState,
	type StartIntervalsIcuBackfillBody,
	type StoredRecord,
	type ToolStreamChunk,
	type TrainerAttachment,
	type TrainerChatHistory,
	type TrainerMessage,
	type TrainerThread,
	type TrainingPlanResponse,
	type UpdateAthleteProfileBody,
	type UpdateCalendarTimezoneBody,
	type UpdateZoneOverridesBody,
	type UIToolCall,
	type WaxedChainReminderSettings,
	type ZonesResponse,
	type ZoneOverride,
	normalizeZoneOverrides,
} from "@fit-analyzer/shared";

import { randomUUID } from "./randomUUID";

const API_BASE = "/api";

function jsonInit(method: string, body: unknown): RequestInit {
	return {
		method,
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify(body),
	};
}

async function request<T>(
	path: string,
	init: RequestInit | undefined,
	fallbackError: string,
): Promise<T> {
	const res = await fetch(`${API_BASE}${path}`, init);
	const data = (await res.json().catch(() => ({}))) as T & { error?: string };
	if (!res.ok) throw new Error(data.error ?? fallbackError);
	return data;
}

/** Delete a resource; one that is already gone counts as deleted. */
async function requestDelete(
	path: string,
	fallbackError: string,
): Promise<void> {
	const res = await fetch(`${API_BASE}${path}`, { method: "DELETE" });
	if (res.ok || res.status === 404) return;
	const data = (await res.json().catch(() => ({}))) as { error?: string };
	throw new Error(data.error ?? fallbackError);
}

/** Fields `PATCH /me/settings` accepts; the server leaves absent ones alone. */
export type UserSettingsPatch = UpdateAthleteProfileBody & {
	enabled?: boolean;
	thresholdKm?: number;
	ntfyTopic?: string;
	coachModel?: string;
	coachVerbosity?: CoachVerbosity;
	coachInstructions?: string;
	favoriteModels?: string[];
	owUserId?: string;
	healthSource?: HealthSource;
	planRefreshEnabled?: boolean;
	proactive?: UpdateProactiveSettingsBody;
	stravaAutoDescription?: StravaDescriptionMode;
};

/** Resolves to all settings as stored after the change. */
export async function updateUserSettings(
	patch: UserSettingsPatch,
): Promise<UserSettingsResponse> {
	return request(
		"/me/settings",
		// Saves are sent one at a time, so a stalled one must not block the rest.
		{ ...jsonInit("PATCH", patch), signal: AbortSignal.timeout(20_000) },
		"Failed to save settings",
	);
}

export interface UserInfo {
	username: string;
	email: string;
	name: string;
}

export interface UserSettingsResponse {
	waxedChainReminder: WaxedChainReminderSettings;
	coachModel: CoachModelSettings;
	coachVerbosity: CoachVerbosity;
	coachInstructions: string;
	coachOnboarded: boolean;
	favoriteModels: string[];
	openwearables: OpenwearablesSettings;
	planRefresh: PlanRefreshSettings;
	proactive: ProactiveSettings;
	healthAutoExport: HealthAutoExportSettings;
	athleteProfile: AthleteProfile;
	stravaAutoDescription: StravaDescriptionMode;
}

export interface AthleteEstimatesResponse {
	inferredLocation: string | null;
	estimatedFtp: number | null;
	estimatedMaxHr: number | null;
}

export async function fetchCurrentUser(): Promise<UserInfo | null> {
	try {
		const res = await fetch(`${API_BASE}/me`);
		if (!res.ok) return null;
		return await res.json();
	} catch {
		return null;
	}
}

export interface StatsResponse {
	health: HealthData | null;
	activityStats: ActivityStats;
	sourceUsed: "openwearables" | "health_auto_export" | null;
	lastSyncAt: string | null;
	history: HealthHistoryEntry[];
	estimatedFtp: number | null;
	estimatedVo2max: number | null;
}

export async function fetchStats(
	startDate: string,
	endDate: string,
): Promise<StatsResponse> {
	const query = new URLSearchParams({ startDate, endDate }).toString();
	return request(`/health?${query}`, undefined, "Failed to fetch stats");
}

export async function fetchHeatmap(
	startDate: string,
	endDate: string,
): Promise<HeatmapResponse> {
	const query = new URLSearchParams({ startDate, endDate }).toString();
	return request(
		`/heatmap?${query}`,
		undefined,
		"Failed to fetch heatmap data",
	);
}

export async function fetchUserSettings(): Promise<UserSettingsResponse> {
	return request("/me/settings", undefined, "Failed to fetch settings");
}

export async function fetchAthleteEstimates(): Promise<AthleteEstimatesResponse> {
	return request(
		"/me/athlete-estimates",
		undefined,
		"Failed to fetch athlete estimates",
	);
}

/** JSON turns the top zone's open end (`Infinity`) into null; restore it. */
async function requestZones(
	path: string,
	init: RequestInit,
	fallbackError: string,
): Promise<ZonesResponse> {
	const zones = await request<ZonesResponse>(
		path,
		{ ...init, cache: "no-store" },
		fallbackError,
	);
	return {
		...zones,
		powerZones: normalizeZoneOverrides(zones.powerZones),
		hrZones: normalizeZoneOverrides(zones.hrZones),
	};
}

export async function fetchZones(): Promise<ZonesResponse> {
	return requestZones("/me/zones", {}, "Failed to fetch zones");
}

export async function updateFavoriteModels(
	favoriteModels: string[],
): Promise<string[]> {
	return (await updateUserSettings({ favoriteModels })).favoriteModels;
}

export async function resetWaxedChainReminderProgress(): Promise<WaxedChainReminderSettings> {
	const data = await request<{
		waxedChainReminder: WaxedChainReminderSettings;
	}>(
		"/me/settings/waxed-chain/reset",
		{ method: "POST" },
		"Failed to reset reminder progress",
	);
	return data.waxedChainReminder;
}

export async function sendWaxedChainReminderTest(): Promise<void> {
	await request(
		"/me/settings/waxed-chain/send-test",
		{ method: "POST" },
		"Failed to send test notification",
	);
}

export async function fetchActivities(): Promise<ActivityListItem[]> {
	const data = await request<{ activities: ActivityListItem[] }>(
		"/activities",
		undefined,
		"Failed to fetch activities",
	);
	return data.activities;
}

/** Completed non-ride sessions (gym, runs, swims) imported from intervals.icu. */
export async function fetchTrainingSessions(): Promise<CrossTrainingSession[]> {
	const data = await request<{ sessions: CrossTrainingSession[] }>(
		"/sessions",
		{ cache: "no-store" },
		"Failed to fetch training sessions",
	);
	return data.sessions;
}

export interface ActivityDetail extends ParsedActivity {
	id: string;
	intervals: Interval[];
	intervalMinutes: string;
	customRanges: [number, number][];
	analysis: string | null;
	analysisToolCalls?: UIToolCall[];
	analysisStatus: AnalysisStatus;
	analysisError: string | null;
}

type StoredActivityDetail = Omit<ActivityDetail, "records"> & {
	records: StoredRecord[];
};

export async function fetchActivity(
	id: string,
	signal?: AbortSignal,
): Promise<ActivityDetail> {
	const data = await request<StoredActivityDetail>(
		`/activities/${id}`,
		{ signal },
		"Failed to fetch activity",
	);
	return {
		id: data.id,
		records: data.records.map((r) => ({
			...r,
			timestamp: new Date(r.timestamp),
		})),
		summary: data.summary,
		laps: data.laps,
		intervals: data.intervals ?? [],
		intervalMinutes: data.intervalMinutes ?? "",
		customRanges: data.customRanges ?? [],
		analysis: data.analysis ?? null,
		analysisToolCalls: data.analysisToolCalls ?? undefined,
		analysisStatus: data.analysisStatus ?? "idle",
		analysisError: data.analysisError ?? null,
	};
}

type AnalysisStreamChunk =
	| { type: "RUN_ERROR"; error?: { message?: string } }
	| { type: "TEXT_MESSAGE_CONTENT"; delta?: string }
	| ToolStreamChunk;

export interface StreamActivityAnalysisCallbacks {
	onText?: (text: string) => void;
	onToolChunk?: (chunk: ToolStreamChunk) => void;
}

/**
 * Watch the coach's analysis of one ride. The analysis runs on the server;
 * this only attaches to it. A page that reopens mid-analysis attaches to the
 * same run and receives its chunks from the beginning. Rejects when the run
 * reports an error.
 */
export async function streamActivityAnalysis(
	activityId: string,
	callbacks: StreamActivityAnalysisCallbacks,
	signal?: AbortSignal,
	options: { regenerate?: boolean } = {},
): Promise<{ text: string; complete: boolean }> {
	const res = await fetch(
		`${API_BASE}/trainer/analyze/${activityId}${options.regenerate ? "?regenerate=true" : ""}`,
		{ method: "POST", signal },
	);
	if (!res.ok) {
		const data = await res.json().catch(() => ({ error: "Analysis failed" }));
		throw new Error((data as { error?: string }).error ?? "Analysis failed");
	}

	const reader = res.body?.getReader();
	if (!reader) throw new Error("Analysis response body is not readable");

	const decoder = new TextDecoder();
	let buffer = "";
	let accumulated = "";

	while (true) {
		const { done, value } = await reader.read();
		if (done) break;

		buffer += decoder.decode(value, { stream: true });
		const events = buffer.split("\n\n");
		buffer = events.pop() ?? "";

		for (const event of events) {
			const dataLine = event
				.split("\n")
				.find((line) => line.startsWith("data: "));
			if (!dataLine) continue;
			const payload = dataLine.slice(6).trim();
			if (payload === "[DONE]") {
				callbacks.onText?.(accumulated);
				return { text: accumulated, complete: true };
			}
			if (!payload) continue;
			let chunk: AnalysisStreamChunk;
			try {
				chunk = JSON.parse(payload);
			} catch {
				// Ignore malformed chunks so the stream stays resilient.
				continue;
			}

			if (chunk.type === "RUN_ERROR") {
				throw new Error(
					chunk.error?.message ?? "Analysis stream reported an error",
				);
			}
			if (chunk.type === "TEXT_MESSAGE_CONTENT") {
				accumulated += chunk.delta ?? "";
				callbacks.onText?.(accumulated);
			}
			if (chunk.type === "TOOL_RESULT") {
				callbacks.onToolChunk?.(chunk);
			}
		}
	}

	if (signal?.aborted) {
		throw new Error("Analysis aborted");
	}

	// The connection closed before the server's final marker, so the analysis
	// is still running or has failed elsewhere; the text gathered so far is
	// not a finished report.
	callbacks.onText?.(accumulated);
	return { text: accumulated, complete: false };
}

export async function saveActivityToServer(
	activity: ParsedActivity,
): Promise<string> {
	const body = {
		summary: activity.summary,
		records: activity.records.map((r) => ({
			...r,
			timestamp: r.timestamp.toISOString(),
		})),
		laps: activity.laps,
	};
	const data = await request<{ id: string }>(
		"/activities",
		jsonInit("POST", body),
		"Failed to save activity",
	);
	return data.id;
}

export async function updateIntervals(
	id: string,
	intervals: Interval[],
	intervalMinutes: string,
	customRanges: [number, number][],
): Promise<void> {
	await request(
		`/activities/${id}/intervals`,
		jsonInit("PATCH", { intervals, intervalMinutes, customRanges }),
		"Failed to update intervals",
	);
}

export async function deleteActivity(id: string): Promise<void> {
	await requestDelete(`/activities/${id}`, "Failed to delete activity");
}

// ─── Threads ─────────────────────────────────────────────────────────────────

export async function fetchThreads(
	activityId: string,
): Promise<TrainerThread[]> {
	const data = await request<{ threads: TrainerThread[] }>(
		`/trainer/threads/${activityId}`,
		undefined,
		"Failed to load threads",
	);
	return data.threads;
}

export async function createThread(
	activityId: string,
	name: string,
	coachModel?: string,
): Promise<TrainerThread> {
	const data = await request<{ thread: TrainerThread }>(
		`/trainer/threads/${activityId}`,
		jsonInit("POST", { name, coachModel }),
		"Failed to create thread",
	);
	return data.thread;
}

export async function appendAnalysisToThread(
	threadId: string,
	analysis: string,
	toolCalls?: UIToolCall[],
): Promise<void> {
	const body: AppendTrainerMessagesBody = {
		messages: [
			{
				id: randomUUID(),
				role: "user",
				content:
					"Here is the generated analysis for this ride. Let's discuss it and dig deeper where useful.",
			},
			{
				id: randomUUID(),
				role: "assistant",
				content: analysis,
				...(toolCalls && toolCalls.length > 0 ? { toolCalls } : {}),
			},
		],
	};
	await request(
		`/trainer/history/${threadId}/messages`,
		jsonInit("POST", body),
		"Failed to add the analysis to the thread",
	);
}

export async function createThreadWithAnalysis(
	activityId: string,
	analysis: string,
	toolCalls?: UIToolCall[],
	name = "Analysis follow-up",
	coachModel?: string,
): Promise<TrainerThread> {
	const thread = await createThread(activityId, name, coachModel);
	await appendAnalysisToThread(thread.id, analysis, toolCalls);
	return thread;
}

export async function renameThread(
	threadId: string,
	name: string,
): Promise<void> {
	await request(
		`/trainer/threads/${threadId}`,
		jsonInit("PATCH", { name }),
		"Failed to rename thread",
	);
}

export async function updateThreadModel(
	threadId: string,
	coachModel: string,
): Promise<void> {
	await request(
		`/trainer/threads/${threadId}`,
		jsonInit("PATCH", { coachModel }),
		"Failed to change the thread's model",
	);
}

export async function deleteThread(threadId: string): Promise<void> {
	await request(
		`/trainer/threads/${threadId}`,
		{ method: "DELETE" },
		"Failed to delete thread",
	);
}

export async function getMostRecentThread(
	activityId: string,
): Promise<TrainerThread | null> {
	const threads = await fetchThreads(activityId);
	if (threads.length === 0) return null;
	return threads.reduce((latest, t) =>
		new Date(t.updatedAt) > new Date(latest.updatedAt) ? t : latest,
	);
}

/** The thread was deleted, has expired or belongs to someone else. */
export class ThreadNotFoundError extends Error {
	constructor() {
		super("Thread not found");
		this.name = "ThreadNotFoundError";
	}
}

export async function fetchTrainerHistory(
	threadId: string,
	signal?: AbortSignal,
	options?: { cursor?: string | null; limit?: number },
): Promise<TrainerChatHistory> {
	const params = new URLSearchParams();
	if (options?.cursor) params.set("cursor", options.cursor);
	if (options?.limit) params.set("limit", String(options.limit));
	const qs = params.toString();
	const url = `${API_BASE}/trainer/history/${threadId}${qs ? `?${qs}` : ""}`;
	const res = await fetch(url, { signal });
	if (res.status === 404) throw new ThreadNotFoundError();
	if (!res.ok) throw new Error("Failed to load messages");
	return res.json();
}

/** Ask the server to stop the coach run behind a stream. The run outlives the page, so detaching is not enough. */
export async function cancelTrainerStream(streamId: string): Promise<void> {
	const res = await fetch(`${API_BASE}/trainer/chat/${streamId}`, {
		method: "DELETE",
	});
	// 404: the run is already over.
	if (!res.ok && res.status !== 404) {
		throw new Error("Failed to stop the coach's reply");
	}
}

/**
 * Delete every message after `messageId`, which is kept, and drop any run
 * still answering the thread. Returns how many messages were deleted.
 */
export async function truncateTrainerHistory(
	threadId: string,
	messageId: string,
): Promise<number> {
	const { deleted } = await request<{ deleted: number }>(
		`/trainer/history/${threadId}/after/${encodeURIComponent(messageId)}`,
		{ method: "DELETE" },
		"Failed to update the thread",
	);
	return deleted;
}

/** Returns how many stored messages were deleted: 0 for one the server never had. */
export async function deleteTrainerMessage(
	threadId: string,
	messageId: string,
): Promise<number> {
	const { deleted } = await request<{ deleted: number }>(
		`/trainer/history/${threadId}/messages/${encodeURIComponent(messageId)}`,
		{ method: "DELETE" },
		"Failed to delete message",
	);
	return deleted;
}

export async function compactTrainerHistory(
	threadId: string,
	signal?: AbortSignal,
): Promise<{
	thread: TrainerThread;
	messages: TrainerMessage[];
	compacted: boolean;
}> {
	const res = await fetch(`${API_BASE}/trainer/compact/${threadId}`, {
		method: "POST",
		signal,
	});
	if (!res.ok) {
		const err = await res.json().catch(() => ({ error: "Compaction failed" }));
		throw new Error((err as { error?: string }).error ?? "Compaction failed");
	}
	return res.json();
}

export async function getCompactionStatus(
	threadId: string,
): Promise<{ running: boolean }> {
	const res = await fetch(`${API_BASE}/trainer/compact/${threadId}/status`);
	if (!res.ok) return { running: false };
	return res.json();
}

export async function forkThread(threadId: string): Promise<TrainerThread> {
	const res = await fetch(`${API_BASE}/trainer/fork/${threadId}`, {
		method: "POST",
	});
	if (!res.ok) throw new Error("Failed to fork thread");
	const data = await res.json();
	return data.thread;
}

// ─── Strava ───────────────────────────────────────────────────────────────────

export interface StravaStatus {
	connected: boolean;
	athleteId?: number;
	scope?: string;
	/** True when the stored token may write activity descriptions. */
	canWrite?: boolean;
}

export async function fetchStravaStatus(): Promise<StravaStatus> {
	return request(
		"/strava/status",
		{ cache: "no-store" },
		"Failed to load Strava status",
	);
}

export interface SyncResult {
	imported: number;
	updated: number;
	skipped?: number;
	/** Rides the provider listed but that could not be imported. */
	failed?: number;
	/** True when the provider's rate limit ended the sync early. */
	rateLimited?: boolean;
}

export async function syncStravaActivities(
	daysBack: number | "all" = 30,
): Promise<SyncResult> {
	return request(
		`/strava/sync?daysBack=${daysBack}`,
		{ method: "POST" },
		"Sync failed",
	);
}

export async function disconnectStrava(): Promise<void> {
	await request(
		"/strava/disconnect",
		{ method: "DELETE" },
		"Failed to disconnect",
	);
}

export function connectStrava(options: { reauthorize?: boolean } = {}): void {
	const query = options.reauthorize ? "?reauthorize=1" : "";
	window.location.href = `${API_BASE}/strava/connect${query}`;
}

// ─── Strava activity descriptions ─────────────────────────────────────────────

export async function fetchStravaDescriptionPreview(
	activityId: string,
): Promise<StravaDescriptionPreview> {
	return request(
		`/activities/${activityId}/strava-description`,
		undefined,
		"Failed to load Strava description",
	);
}

/**
 * POST/DELETE a description action. The server answers with a result object even
 * for non-2xx statuses (409 for a reconnect, 404 for a missing ride), so only a
 * body without a `status` is a transport failure worth throwing.
 */
async function stravaDescriptionAction(
	activityId: string,
	init: {
		method: "POST" | "DELETE";
		path?: string;
		body?: string;
		query?: string;
	},
): Promise<StravaDescriptionPublishResponse> {
	const res = await fetch(
		`${API_BASE}/activities/${activityId}/strava-description${init.path ?? ""}${init.query ?? ""}`,
		{
			method: init.method,
			headers: { "Content-Type": "application/json" },
			body: init.body,
		},
	);
	const data = (await res
		.json()
		.catch(() => ({ status: "error", error: "Strava request failed" }))) as
		| StravaDescriptionPublishResponse
		| { error?: string };
	if (!res.ok && !("status" in data)) {
		throw new Error(
			(data as { error?: string }).error ?? "Strava request failed",
		);
	}
	return data as StravaDescriptionPublishResponse;
}

export function publishStravaDescription(
	activityId: string,
	input: { text?: string; force?: boolean } = {},
): Promise<StravaDescriptionPublishResponse> {
	return stravaDescriptionAction(activityId, {
		method: "POST",
		path: "/publish",
		body: JSON.stringify(input),
	});
}

export function removeStravaDescription(
	activityId: string,
	input: { force?: boolean } = {},
): Promise<StravaDescriptionPublishResponse> {
	return stravaDescriptionAction(activityId, {
		method: "DELETE",
		query: input.force ? "?force=1" : undefined,
	});
}

export async function registerStravaWebhook(): Promise<{ id: number }> {
	return request(
		"/strava/webhook/subscription",
		{ method: "POST" },
		"Registration failed",
	);
}

export async function unregisterStravaWebhook(): Promise<void> {
	await request(
		"/strava/webhook/subscription",
		{ method: "DELETE" },
		"Failed to remove webhook",
	);
}

// ─── Google Calendar ──────────────────────────────────────────────────────────

export async function fetchGoogleCalendarStatus(): Promise<GoogleCalendarStatus> {
	return request(
		"/google/status",
		{ cache: "no-store" },
		"Failed to load Google Calendar status",
	);
}

/** Start the Calendar connection flow, carrying the browser-detected
 * training timezone through to the callback. */
export function connectGoogleCalendar(): void {
	const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone;
	window.location.href = `${API_BASE}/google/connect?tz=${encodeURIComponent(timezone)}`;
}

export async function disconnectGoogleCalendar(): Promise<void> {
	await request(
		"/google/disconnect",
		{ method: "DELETE" },
		"Failed to disconnect",
	);
}

export async function updateCalendarTimezone(timezone: string): Promise<void> {
	await request(
		"/me/training-timezone",
		jsonInit("PATCH", { timezone } satisfies UpdateCalendarTimezoneBody),
		"Failed to update timezone",
	);
}

/** The stored training timezone, or null when none was set yet. */
export async function fetchTrainingTimezone(): Promise<string | null> {
	const data = await request<{ timezone: string | null }>(
		"/me/training-timezone",
		{ cache: "no-store" },
		"Failed to load timezone",
	);
	return data.timezone;
}

// ─── IntervalsIcu ────────────────────────────────────────────────────────────

export async function fetchIntervalsIcuStatus(): Promise<IntervalsIcuStatus> {
	return request(
		"/intervals-icu/status",
		{ cache: "no-store" },
		"Failed to load intervals.icu status",
	);
}

export async function connectIntervalsIcu(
	input: Omit<ConnectIntervalsIcuBody, "timezone"> & { timezone?: string },
): Promise<IntervalsIcuStatus> {
	return request(
		"/intervals-icu/connect",
		jsonInit("POST", {
			apiKey: input.apiKey,
			timezone:
				input.timezone ?? Intl.DateTimeFormat().resolvedOptions().timeZone,
			backfillDays: input.backfillDays ?? null,
		} satisfies ConnectIntervalsIcuBody),
		"Failed to connect intervals.icu",
	);
}

export async function startIntervalsIcuBackfill(
	days: number,
): Promise<IntervalsIcuStatus> {
	return request(
		"/intervals-icu/backfill",
		jsonInit("POST", { days } satisfies StartIntervalsIcuBackfillBody),
		"Failed to start history import",
	);
}

export async function disconnectIntervalsIcu(): Promise<void> {
	await request(
		"/intervals-icu/disconnect",
		{ method: "DELETE" },
		"Failed to disconnect",
	);
}

export async function syncIntervalsIcuNow(): Promise<{
	imported: number;
	updated: number;
	sessionsImported: number;
	sessionsUpdated: number;
	skipped: number;
	failed: number;
	errors: string[];
}> {
	return request("/intervals-icu/sync", { method: "POST" }, "Sync failed");
}

// ─── iGPSPORT ────────────────────────────────────────────────────────────────

export async function fetchIgpsportStatus(): Promise<IgpsportStatus> {
	return request(
		"/igpsport/status",
		{ cache: "no-store" },
		"Failed to load iGPSPORT status",
	);
}

export async function connectIgpsport(
	input: ConnectIgpsportBody,
): Promise<IgpsportStatus> {
	return request(
		"/igpsport/connect",
		jsonInit("POST", input),
		"Failed to connect iGPSPORT",
	);
}

export async function disconnectIgpsport(): Promise<void> {
	await request(
		"/igpsport/disconnect",
		{ method: "DELETE" },
		"Failed to disconnect",
	);
}

export async function syncIgpsportNow(): Promise<IgpsportSyncResult> {
	return request("/igpsport/sync", { method: "POST" }, "Sync failed");
}

// ─── Training plan ────────────────────────────────────────────────────────────

export async function fetchTrainingPlan(
	date?: string | null,
): Promise<TrainingPlanResponse> {
	const query = date ? `?date=${encodeURIComponent(date)}` : "";
	return request(
		`/plan${query}`,
		{ cache: "no-store" },
		"Failed to load training plan",
	);
}

export async function refreshTrainingPlan(): Promise<{
	weekKey: string;
	plan: TrainingPlanResponse;
}> {
	return request(
		"/plan/refresh",
		{ method: "POST" },
		"Failed to refresh training plan",
	);
}

// ─── Training state (ADR-0009) ───────────────────────────────────────────────

export async function fetchTrainingNotes(): Promise<TrainingNote[]> {
	const data = await request<TrainingNotesResponse>(
		"/training-state/notes",
		{ cache: "no-store" },
		"Failed to load Training state",
	);
	return data.notes ?? [];
}

export async function createTrainingNote(
	input: CreateTrainingNoteBody,
): Promise<TrainingNote> {
	const data = await request<{ note: TrainingNote }>(
		"/training-state/notes",
		jsonInit("POST", input),
		"Failed to add Training note",
	);
	return data.note;
}

export async function updateTrainingNote(
	id: string,
	input: UpdateTrainingNoteBody,
): Promise<TrainingNote> {
	const data = await request<{ note: TrainingNote }>(
		`/training-state/notes/${id}`,
		jsonInit("PATCH", input),
		"Failed to update Training note",
	);
	return data.note;
}

export async function deleteTrainingNote(id: string): Promise<void> {
	await requestDelete(
		`/training-state/notes/${id}`,
		"Failed to delete Training note",
	);
}

export async function fetchRefreshLog(): Promise<PlanRefreshLogEntry[]> {
	const data = await request<PlanRefreshLogResponse>(
		"/training-state/refresh-log",
		{ cache: "no-store" },
		"Failed to load Refresh log",
	);
	return data.entries ?? [];
}

export interface StravaEventsPage {
	events: StravaClubEvent[];
	hasMore: boolean;
	total: number;
}

export async function fetchStravaEvents(
	page = 1,
	perPage = 20,
): Promise<StravaEventsPage> {
	return request(
		`/strava/events?page=${page}&perPage=${perPage}`,
		undefined,
		"Failed to fetch Strava events",
	);
}

export async function fetchRouteGpx(routeId: string): Promise<{
	coordinates: ([number, number] | [number, number, number])[];
	gpx: string | null;
}> {
	return request(
		`/strava/routes/${routeId}/gpx`,
		undefined,
		"Failed to load route",
	);
}

// ─── Wahoo ────────────────────────────────────────────────────────────────────

export interface WahooStatus {
	connected: boolean;
	wahooUserId?: number | null;
	scope?: string;
	webhookEnabled?: boolean | null;
}

export async function fetchWahooStatus(): Promise<WahooStatus> {
	return request(
		"/wahoo/status",
		{ cache: "no-store" },
		"Failed to load Wahoo status",
	);
}

export async function syncWahooActivities(
	daysBack: number | "all" = 30,
): Promise<SyncResult> {
	return request(
		`/wahoo/sync?daysBack=${daysBack}`,
		{ method: "POST" },
		"Sync failed",
	);
}

export async function disconnectWahoo(): Promise<void> {
	await request(
		"/wahoo/disconnect",
		{ method: "DELETE" },
		"Failed to disconnect",
	);
}

export function connectWahoo(): void {
	window.location.href = `${API_BASE}/wahoo/connect`;
}

export async function registerWahooWebhook(): Promise<void> {
	await request(
		"/wahoo/webhook/register",
		{ method: "POST" },
		"Failed to register webhook",
	);
}

export async function unregisterWahooWebhook(): Promise<void> {
	await request(
		"/wahoo/webhook/register",
		{ method: "DELETE" },
		"Failed to unregister webhook",
	);
}

// ─── Trainer ─────────────────────────────────────────────────────────────────

export async function fetchAvailableModels(): Promise<ModelEntry[]> {
	const res = await fetch(`${API_BASE}/trainer/models`);
	if (!res.ok) return [...AVAILABLE_MODELS];
	const data = (await res.json()) as { models?: ModelEntry[] };
	return data.models ?? [...AVAILABLE_MODELS];
}

export async function uploadTrainerAttachment(
	file: Blob,
	name: string,
	width: number,
	height: number,
	mediaType: string,
	signal?: AbortSignal,
): Promise<TrainerAttachment> {
	const form = new FormData();
	form.append("file", file, name || "image");
	form.append("width", String(Math.round(width)));
	form.append("height", String(Math.round(height)));
	const res = await fetch(`${API_BASE}/trainer/attachments`, {
		method: "POST",
		body: form,
		signal,
	});
	if (!res.ok) {
		const err = (await res.json().catch(() => ({}))) as { error?: string };
		throw new Error(err.error ?? `Upload failed (${res.status})`);
	}
	const data = (await res.json()) as { attachment: TrainerAttachment };
	return data.attachment;
}

export function trainerAttachmentUrl(id: string): string {
	return `${API_BASE}/trainer/attachments/${id}`;
}

/**
 * The filename in a `Content-Disposition` header. `filename*` carries the real,
 * percent-encoded name; `filename` is a plain ASCII fallback.
 */
function parseContentDispositionFilename(header: string | null): string | null {
	if (!header) return null;
	const encoded = /filename\*=UTF-8''([^;\s]+)/i.exec(header)?.[1];
	if (encoded) {
		try {
			return decodeURIComponent(encoded);
		} catch {
			// Malformed encoding: use the fallback name.
		}
	}
	return /filename="?([^";]+)"?/i.exec(header)?.[1] ?? null;
}

export async function exportTrainerThread(
	threadId: string,
): Promise<{ filename: string; markdown: string }> {
	const res = await fetch(`${API_BASE}/trainer/export/${threadId}`);
	if (!res.ok) {
		const err = await res.json().catch(() => ({ error: "Export failed" }));
		throw new Error((err as { error?: string }).error ?? "Export failed");
	}
	const filename =
		parseContentDispositionFilename(res.headers.get("Content-Disposition")) ??
		`thread-${threadId}.md`;
	const markdown = await res.text();
	return { filename, markdown };
}

// ─── Proactive coach check-ins ─────────────────────────────────────────────

export interface CheckinQuery {
	limit?: number;
	before?: string | null;
	kind?: CheckinKind | null;
	rideKey?: string | null;
	activityId?: string | null;
	date?: string | null;
}

export async function fetchCheckins(
	query: CheckinQuery = {},
): Promise<CoachCheckinsResponse> {
	const params = new URLSearchParams();
	if (query.limit != null) params.set("limit", String(query.limit));
	if (query.before) params.set("before", query.before);
	if (query.kind) params.set("kind", query.kind);
	if (query.rideKey) params.set("rideKey", query.rideKey);
	if (query.activityId) params.set("activityId", query.activityId);
	if (query.date) params.set("date", query.date);
	const qs = params.toString();
	return request(
		`/coach/checkins${qs ? `?${qs}` : ""}`,
		{ cache: "no-store" },
		"Failed to fetch check-ins",
	);
}

export async function fetchCheckin(id: string): Promise<CoachCheckin> {
	return request(
		`/coach/checkins/${encodeURIComponent(id)}`,
		{ cache: "no-store" },
		"Failed to fetch check-in",
	);
}

export async function fetchUnreadCheckinCount(): Promise<number> {
	const data = await request<{ unreadCount: number }>(
		"/coach/checkins/unread-count",
		{ cache: "no-store" },
		"Failed to fetch unread check-ins",
	);
	return data.unreadCount;
}

export async function markCheckinRead(id: string): Promise<CoachCheckin> {
	const data = await request<{ checkin: CoachCheckin }>(
		`/coach/checkins/${encodeURIComponent(id)}/read`,
		{ method: "POST" },
		"Failed to mark check-in read",
	);
	return data.checkin;
}

export async function dismissCheckin(id: string): Promise<CoachCheckin> {
	const data = await request<{ checkin: CoachCheckin }>(
		`/coach/checkins/${encodeURIComponent(id)}/dismiss`,
		{ method: "POST" },
		"Failed to dismiss check-in",
	);
	return data.checkin;
}

export async function markAllCheckinsRead(): Promise<number> {
	const data = await request<{ ok: true; updated: number }>(
		"/coach/checkins/read-all",
		{ method: "POST" },
		"Failed to mark all check-ins read",
	);
	return data.updated;
}

export async function sendProactiveTestNotification(): Promise<void> {
	await request(
		"/me/settings/proactive/send-test",
		{ method: "POST" },
		"Failed to send test notification",
	);
}

// ─── Health Auto Export ────────────────────────────────────────────────────

export interface HaeStatus {
	configured: boolean;
	lastSyncAt?: string | null;
	healthSource?: HealthSource;
}

export async function fetchHaeStatus(): Promise<HaeStatus> {
	return request(
		"/health-auto-export/status",
		undefined,
		"Failed to fetch HAE status",
	);
}

export async function generateHaeKey(): Promise<{ apiKey: string }> {
	return request(
		"/health-auto-export/generate-key",
		{ method: "POST" },
		"Failed to generate key",
	);
}

export async function clearHaeSettings(): Promise<void> {
	await request("/health-auto-export", { method: "DELETE" }, "Failed to clear");
}

// ─── Zone overrides ────────────────────────────────────────────────────────

export async function updateZoneOverrides(
	input: UpdateZoneOverridesBody,
): Promise<ZonesResponse> {
	return requestZones(
		"/me/zones",
		jsonInit("PUT", input),
		"Failed to update zones",
	);
}

export async function resetZoneOverrides(): Promise<ZonesResponse> {
	return requestZones(
		"/me/zones/reset",
		{ method: "POST" },
		"Failed to reset zones",
	);
}

// ─── Profile changelog ─────────────────────────────────────────────────────

export interface ProfileChangesResponse {
	entries: ProfileChangeEntry[];
}

export async function fetchProfileChanges(): Promise<ProfileChangeEntry[]> {
	const data = await request<ProfileChangesResponse>(
		"/me/profile-changes",
		{ cache: "no-store" },
		"Failed to fetch profile changes",
	);
	return data.entries;
}
