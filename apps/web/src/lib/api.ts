import {
	AVAILABLE_MODELS,
	type ActivityListItem,
	type ActivityStats,
	type AnalysisStatus,
	type AthleteProfile,
	type CoachModelSettings,
	type CoachVerbosity,
	type ConnectIntervalsIcuBody,
	type CrossTrainingSession,
	type GoogleCalendarStatus,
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
} from "@fit-analyzer/shared";

const API_BASE = "/api";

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
	favoriteModels: string[];
	openwearables: OpenwearablesSettings;
	planRefresh: PlanRefreshSettings;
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
	const res = await fetch(
		`${API_BASE}/health?startDate=${encodeURIComponent(startDate)}&endDate=${encodeURIComponent(endDate)}`,
	);
	if (!res.ok) throw new Error("Failed to fetch stats");
	return res.json();
}

export async function fetchHeatmap(
	startDate: string,
	endDate: string,
): Promise<HeatmapResponse> {
	const res = await fetch(
		`${API_BASE}/heatmap?startDate=${encodeURIComponent(startDate)}&endDate=${encodeURIComponent(endDate)}`,
	);
	if (!res.ok) throw new Error("Failed to fetch heatmap data");
	return res.json();
}

export async function fetchUserSettings(): Promise<UserSettingsResponse> {
	const res = await fetch(`${API_BASE}/me/settings`);
	if (!res.ok) throw new Error("Failed to fetch settings");
	return res.json();
}

export async function fetchAthleteEstimates(): Promise<AthleteEstimatesResponse> {
	const res = await fetch(`${API_BASE}/me/athlete-estimates`);
	if (!res.ok) throw new Error("Failed to fetch athlete estimates");
	return res.json();
}

export async function fetchZones(): Promise<ZonesResponse> {
	const res = await fetch(`${API_BASE}/me/zones`, { cache: "no-store" });
	if (!res.ok) throw new Error("Failed to fetch zones");
	return res.json();
}

export async function updateWaxedChainReminderSettings(input: {
	enabled: boolean;
	thresholdKm: number;
	ntfyTopic: string;
}): Promise<WaxedChainReminderSettings> {
	const res = await fetch(`${API_BASE}/me/settings`, {
		method: "PATCH",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify(input),
	});

	const data = await res
		.json()
		.catch(() => ({ error: "Failed to update settings" }));

	if (!res.ok) {
		throw new Error(
			(data as { error?: string }).error ?? "Failed to update settings",
		);
	}

	return (data as UserSettingsResponse).waxedChainReminder;
}

export async function updateCoachModelSettings(input: {
	coachModel: string;
}): Promise<CoachModelSettings> {
	const res = await fetch(`${API_BASE}/me/settings`, {
		method: "PATCH",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify({ coachModel: input.coachModel }),
	});

	const data = await res
		.json()
		.catch(() => ({ error: "Failed to update settings" }));

	if (!res.ok) {
		throw new Error(
			(data as { error?: string }).error ?? "Failed to update settings",
		);
	}

	return (data as UserSettingsResponse).coachModel;
}

export async function updateCoachVerbosity(input: {
	verbosity: CoachVerbosity;
}): Promise<CoachVerbosity> {
	const res = await fetch(`${API_BASE}/me/settings`, {
		method: "PATCH",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify({ coachVerbosity: input.verbosity }),
	});

	const data = await res
		.json()
		.catch(() => ({ error: "Failed to update settings" }));

	if (!res.ok) {
		throw new Error(
			(data as { error?: string }).error ?? "Failed to update settings",
		);
	}

	return (data as UserSettingsResponse).coachVerbosity;
}

export async function updateCoachInstructions(input: {
	instructions: string;
}): Promise<string> {
	const res = await fetch(`${API_BASE}/me/settings`, {
		method: "PATCH",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify({ coachInstructions: input.instructions }),
	});

	const data = await res
		.json()
		.catch(() => ({ error: "Failed to update settings" }));

	if (!res.ok) {
		throw new Error(
			(data as { error?: string }).error ?? "Failed to update settings",
		);
	}

	return (data as UserSettingsResponse).coachInstructions;
}

export async function updateFavoriteModels(
	favoriteModels: string[],
): Promise<string[]> {
	const res = await fetch(`${API_BASE}/me/settings`, {
		method: "PATCH",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify({ favoriteModels }),
	});

	const data = await res
		.json()
		.catch(() => ({ error: "Failed to update favorites" }));

	if (!res.ok) {
		throw new Error(
			(data as { error?: string }).error ?? "Failed to update favorites",
		);
	}

	return (data as UserSettingsResponse).favoriteModels;
}

export async function resetWaxedChainReminderProgress(): Promise<WaxedChainReminderSettings> {
	const res = await fetch(`${API_BASE}/me/settings/waxed-chain/reset`, {
		method: "POST",
	});

	const data = await res
		.json()
		.catch(() => ({ error: "Failed to reset reminder progress" }));

	if (!res.ok) {
		throw new Error(
			(data as { error?: string }).error ?? "Failed to reset reminder progress",
		);
	}

	return (data as UserSettingsResponse).waxedChainReminder;
}

export async function sendWaxedChainReminderTest(): Promise<void> {
	const res = await fetch(`${API_BASE}/me/settings/waxed-chain/send-test`, {
		method: "POST",
	});

	const data = await res
		.json()
		.catch(() => ({ error: "Failed to send test notification" }));

	if (!res.ok) {
		throw new Error(
			(data as { error?: string }).error ?? "Failed to send test notification",
		);
	}
}

export async function updateOpenwearablesSettings(input: {
	owUserId: string;
}): Promise<OpenwearablesSettings> {
	const res = await fetch(`${API_BASE}/me/settings`, {
		method: "PATCH",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify({ owUserId: input.owUserId }),
	});
	const data = await res
		.json()
		.catch(() => ({ error: "Failed to update settings" }));
	if (!res.ok) {
		throw new Error(
			(data as { error?: string }).error ?? "Failed to update settings",
		);
	}
	return (data as UserSettingsResponse).openwearables;
}

export async function fetchActivities(): Promise<ActivityListItem[]> {
	const res = await fetch(`${API_BASE}/activities`);
	if (!res.ok) throw new Error("Failed to fetch activities");
	const data = await res.json();
	return data.activities;
}

/** Completed non-ride sessions (gym, runs, swims) imported from intervals.icu. */
export async function fetchTrainingSessions(): Promise<CrossTrainingSession[]> {
	const res = await fetch(`${API_BASE}/sessions`, { cache: "no-store" });
	if (!res.ok) throw new Error("Failed to fetch training sessions");
	const data = (await res.json()) as {
		sessions: CrossTrainingSession[];
	};
	return data.sessions;
}

export async function fetchActivity(id: string): Promise<
	ParsedActivity & {
		id: string;
		intervals: Interval[];
		intervalMinutes: string;
		customRanges: [number, number][];
		analysis?: string | null;
		analysisToolCalls?: UIToolCall[];
		analysisStatus: AnalysisStatus;
		analysisError: string | null;
	}
> {
	const res = await fetch(`${API_BASE}/activities/${id}`);
	if (!res.ok) throw new Error("Failed to fetch activity");
	const data = await res.json();
	return {
		id: data.id,
		records: data.records.map((r: StoredRecord) => ({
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

export interface StreamActivityAnalysisCallbacks {
	onText?: (text: string) => void;
	onToolChunk?: (chunk: ToolStreamChunk) => void;
	onError?: (error: { message: string }) => void;
}

/**
 * Watch the coach's analysis of one ride. The analysis runs on the server;
 * this only attaches to it. A page that reopens mid-analysis attaches to the
 * same run and receives its chunks from the beginning.
 */
export async function streamActivityAnalysis(
	activityId: string,
	callbacks: StreamActivityAnalysisCallbacks,
	signal?: AbortSignal,
	options: { regenerate?: boolean } = {},
): Promise<{ text: string; toolCalls: UIToolCall[]; complete: boolean }> {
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
	const toolCalls: UIToolCall[] = [];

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
				return { text: accumulated, toolCalls, complete: true };
			}
			if (!payload) continue;
			try {
				const chunk = JSON.parse(payload) as
					| {
							type: string;
							delta?: string;
							content?: string;
							error?: { message?: string };
					  }
					| ToolStreamChunk;

				if (chunk.type === "RUN_ERROR") {
					const message =
						"error" in chunk && chunk.error?.message
							? chunk.error.message
							: "Analysis stream reported an error";
					callbacks.onError?.({ message });
					throw new Error(message);
				}

				if (chunk.type === "TEXT_MESSAGE_CONTENT") {
					const delta =
						typeof (chunk as { delta?: string }).delta === "string"
							? (chunk as { delta: string }).delta
							: typeof (chunk as { content?: string }).content === "string"
								? (chunk as { content: string }).content
								: "";
					accumulated += delta;
					callbacks.onText?.(accumulated);
				}

				if (chunk.type === "TOOL_RESULT") {
					const toolChunk = chunk as ToolStreamChunk;
					callbacks.onToolChunk?.(toolChunk);
					const existing = toolCalls.find((t) => t.id === toolChunk.toolCallId);
					const incoming: UIToolCall = {
						id: toolChunk.toolCallId,
						name: toolChunk.toolName,
						arguments: existing?.arguments ?? {},
						status: toolChunk.error ? "error" : "done",
						result: {
							id: toolChunk.toolCallId,
							name: toolChunk.toolName,
							content: toolChunk.content,
							display: toolChunk.display,
							error: toolChunk.error,
						},
					};
					const idx = toolCalls.findIndex((t) => t.id === incoming.id);
					if (idx === -1) {
						toolCalls.push(incoming);
					} else {
						toolCalls[idx] = incoming;
					}
				}
			} catch {
				// Ignore malformed chunks so the stream stays resilient.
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
	return { text: accumulated, toolCalls, complete: false };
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
	const res = await fetch(`${API_BASE}/activities`, {
		method: "POST",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify(body),
	});
	if (!res.ok) throw new Error("Failed to save activity");
	const data = await res.json();
	return data.id;
}

export async function updateIntervals(
	id: string,
	intervals: Interval[],
	intervalMinutes: string,
	customRanges: [number, number][],
): Promise<void> {
	const res = await fetch(`${API_BASE}/activities/${id}/intervals`, {
		method: "PATCH",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify({ intervals, intervalMinutes, customRanges }),
	});
	if (!res.ok) throw new Error("Failed to update intervals");
}

export async function deleteActivity(id: string): Promise<void> {
	const res = await fetch(`${API_BASE}/activities/${id}`, { method: "DELETE" });
	if (!res.ok && res.status !== 404)
		throw new Error("Failed to delete activity");
}

import { randomUUID } from "./randomUUID";

// ─── Threads ─────────────────────────────────────────────────────────────────

export async function fetchThreads(
	activityId: string,
): Promise<TrainerThread[]> {
	const res = await fetch(`${API_BASE}/trainer/threads/${activityId}`);
	if (!res.ok) return [];
	const data = await res.json();
	return data.threads ?? [];
}

export async function createThread(
	activityId: string,
	name: string,
	coachModel?: string,
): Promise<TrainerThread> {
	const res = await fetch(`${API_BASE}/trainer/threads/${activityId}`, {
		method: "POST",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify({ name, coachModel }),
	});
	if (!res.ok) throw new Error("Failed to create thread");
	const data = await res.json();
	return data.thread;
}

export async function appendAnalysisToThread(
	threadId: string,
	analysis: string,
	toolCalls?: UIToolCall[],
): Promise<void> {
	const history = await fetchTrainerHistory(threadId, undefined, { limit: 1 });
	const now = new Date().toISOString();
	const newMessages: TrainerMessage[] = [
		{
			id: randomUUID(),
			role: "user",
			content:
				"Here is the generated analysis for this ride. Let's discuss it and dig deeper where useful.",
			createdAt: now,
		},
		{
			id: randomUUID(),
			role: "assistant",
			content: analysis,
			createdAt: now,
			...(toolCalls && toolCalls.length > 0 ? { toolCalls } : {}),
		},
	];
	await saveTrainerHistory(threadId, [...history.messages, ...newMessages]);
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
	await fetch(`${API_BASE}/trainer/threads/${threadId}`, {
		method: "PATCH",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify({ name }),
	});
}

export async function updateThreadModel(
	threadId: string,
	coachModel: string,
): Promise<void> {
	await fetch(`${API_BASE}/trainer/threads/${threadId}`, {
		method: "PATCH",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify({ coachModel }),
	});
}

export async function updateThreadContextTokens(
	threadId: string,
	contextTokens: number,
): Promise<void> {
	await fetch(`${API_BASE}/trainer/threads/${threadId}`, {
		method: "PATCH",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify({ contextTokens }),
	});
}

export async function deleteThread(threadId: string): Promise<void> {
	await fetch(`${API_BASE}/trainer/threads/${threadId}`, { method: "DELETE" });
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
	if (!res.ok)
		return {
			threadId,
			messages: [],
			updatedAt: new Date().toISOString(),
			nextCursor: null,
			hasMore: false,
			total: 0,
			activeStreamId: null,
		};
	return res.json();
}

/** Ask the server to stop the coach run behind a stream. The run outlives the page, so detaching is not enough. */
export async function cancelTrainerStream(streamId: string): Promise<void> {
	await fetch(`${API_BASE}/trainer/chat/${streamId}`, {
		method: "DELETE",
		credentials: "same-origin",
	});
}

export async function saveTrainerHistory(
	threadId: string,
	messages: TrainerMessage[],
): Promise<void> {
	await fetch(`${API_BASE}/trainer/history/${threadId}`, {
		method: "PUT",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify({ messages }),
	});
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
	const res = await fetch(`${API_BASE}/strava/status`);
	if (!res.ok) return { connected: false };
	return res.json();
}

export async function syncStravaActivities(
	daysBack: number | "all" = 30,
): Promise<{ imported: number; updated: number }> {
	const res = await fetch(`${API_BASE}/strava/sync?daysBack=${daysBack}`, {
		method: "POST",
	});
	if (!res.ok) {
		const err = await res.json().catch(() => ({ error: "Sync failed" }));
		throw new Error((err as { error?: string }).error ?? "Sync failed");
	}
	return res.json();
}

export async function disconnectStrava(): Promise<void> {
	await fetch(`${API_BASE}/strava/disconnect`, { method: "DELETE" });
}

export function connectStrava(options: { reauthorize?: boolean } = {}): void {
	const query = options.reauthorize ? "?reauthorize=1" : "";
	window.location.href = `${API_BASE}/strava/connect${query}`;
}

// ─── Strava activity descriptions ─────────────────────────────────────────────

export async function fetchStravaDescriptionPreview(
	activityId: string,
): Promise<StravaDescriptionPreview> {
	const res = await fetch(
		`${API_BASE}/activities/${activityId}/strava-description`,
	);
	if (!res.ok) throw new Error("Failed to load Strava description");
	return res.json();
}

/**
 * POST/DELETE a description action. The server answers with a result object even
 * for non-2xx statuses (409 for a reconnect, 404 for a missing ride), so only a
 * body without a `status` is a transport failure worth throwing.
 */
async function stravaDescriptionAction(
	activityId: string,
	init: { method: "POST" | "DELETE"; body?: string; query?: string },
): Promise<StravaDescriptionPublishResponse> {
	const res = await fetch(
		`${API_BASE}/activities/${activityId}/strava-description${init.query ?? ""}`,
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

export async function updateStravaAutoDescription(
	mode: StravaDescriptionMode,
): Promise<StravaDescriptionMode> {
	const res = await fetch(`${API_BASE}/me/settings`, {
		method: "PATCH",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify({ stravaAutoDescription: mode }),
	});
	const data = await res
		.json()
		.catch(() => ({ error: "Failed to update settings" }));
	if (!res.ok) {
		throw new Error(
			(data as { error?: string }).error ?? "Failed to update settings",
		);
	}
	return (data as UserSettingsResponse).stravaAutoDescription;
}

export async function registerStravaWebhook(): Promise<{ id: number }> {
	const res = await fetch(`${API_BASE}/strava/webhook/subscription`, {
		method: "POST",
	});
	const data = await res.json();
	if (!res.ok)
		throw new Error(
			(data as { error?: string }).error ?? "Registration failed",
		);
	return data;
}

export async function unregisterStravaWebhook(): Promise<void> {
	const res = await fetch(`${API_BASE}/strava/webhook/subscription`, {
		method: "DELETE",
	});
	if (!res.ok) {
		const data = await res.json().catch(() => ({ error: "Failed" }));
		throw new Error(
			(data as { error?: string }).error ?? "Failed to remove webhook",
		);
	}
}

// ─── Google Calendar ──────────────────────────────────────────────────────────

export async function fetchGoogleCalendarStatus(): Promise<GoogleCalendarStatus> {
	const res = await fetch(`${API_BASE}/google/status`);
	if (!res.ok)
		return {
			connected: false,
			calendarId: null,
			timezone: null,
			calendarUrl: null,
		};
	return res.json();
}

/** Start the Calendar connection flow, carrying the browser-detected
 * training timezone through to the callback. */
export function connectGoogleCalendar(): void {
	const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone;
	window.location.href = `${API_BASE}/google/connect?tz=${encodeURIComponent(timezone)}`;
}

export async function disconnectGoogleCalendar(): Promise<void> {
	await fetch(`${API_BASE}/google/disconnect`, { method: "DELETE" });
}

export async function updateCalendarTimezone(timezone: string): Promise<void> {
	const res = await fetch(`${API_BASE}/me/training-timezone`, {
		method: "PATCH",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify({ timezone } satisfies UpdateCalendarTimezoneBody),
	});
	if (!res.ok) {
		const data = await res.json().catch(() => ({ error: "Failed" }));
		throw new Error(
			(data as { error?: string }).error ?? "Failed to update timezone",
		);
	}
}

/** The athlete's training timezone, shared by every plan target. */
export async function fetchTrainingTimezone(): Promise<string | null> {
	const res = await fetch(`${API_BASE}/me/training-timezone`, {
		cache: "no-store",
	});
	if (!res.ok) return null;
	const data = (await res.json()) as { timezone: string | null };
	return data.timezone;
}

// ─── IntervalsIcu ────────────────────────────────────────────────────────────

export async function fetchIntervalsIcuStatus(): Promise<IntervalsIcuStatus> {
	const res = await fetch(`${API_BASE}/intervals-icu/status`, {
		cache: "no-store",
	});
	if (!res.ok)
		return {
			connected: false,
			athleteId: null,
			athleteName: null,
			keyValid: null,
			lastSyncAt: null,
			backfill: {
				status: "idle",
				imported: 0,
				failed: 0,
				days: null,
				startedAt: null,
				finishedAt: null,
				error: null,
			},
		};
	return res.json();
}

export async function connectIntervalsIcu(
	input: Omit<ConnectIntervalsIcuBody, "timezone"> & { timezone?: string },
): Promise<IntervalsIcuStatus> {
	const res = await fetch(`${API_BASE}/intervals-icu/connect`, {
		method: "POST",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify({
			apiKey: input.apiKey,
			timezone:
				input.timezone ?? Intl.DateTimeFormat().resolvedOptions().timeZone,
			backfillDays: input.backfillDays ?? null,
		} satisfies ConnectIntervalsIcuBody),
	});
	const data = await res.json().catch(() => ({ error: "Failed to connect" }));
	if (!res.ok) {
		throw new Error(
			(data as { error?: string }).error ?? "Failed to connect intervals.icu",
		);
	}
	return data as IntervalsIcuStatus;
}

/**
 * Start a background history import for the chosen number of days. The
 * request returns the connection status with `backfill.status = "running"`;
 * poll `fetchIntervalsIcuStatus` for progress.
 */
export async function startIntervalsIcuBackfill(
	days: number,
): Promise<IntervalsIcuStatus> {
	const res = await fetch(`${API_BASE}/intervals-icu/backfill`, {
		method: "POST",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify({ days } satisfies StartIntervalsIcuBackfillBody),
	});
	const data = await res
		.json()
		.catch(() => ({ error: "Failed to start history import" }));
	if (!res.ok) {
		throw new Error(
			(data as { error?: string }).error ?? "Failed to start history import",
		);
	}
	return data as IntervalsIcuStatus;
}

export async function disconnectIntervalsIcu(): Promise<void> {
	await fetch(`${API_BASE}/intervals-icu/disconnect`, { method: "DELETE" });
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
	const res = await fetch(`${API_BASE}/intervals-icu/sync`, { method: "POST" });
	const data = await res.json().catch(() => ({ error: "Sync failed" }));
	if (!res.ok) {
		throw new Error((data as { error?: string }).error ?? "Sync failed");
	}
	return data as {
		imported: number;
		updated: number;
		sessionsImported: number;
		sessionsUpdated: number;
		skipped: number;
		failed: number;
		errors: string[];
	};
}

// ─── Training plan ────────────────────────────────────────────────────────────

export async function fetchTrainingPlan(): Promise<TrainingPlanResponse> {
	const res = await fetch(`${API_BASE}/plan`, { cache: "no-store" });
	if (!res.ok) {
		const data = await res.json().catch(() => ({ error: "Failed" }));
		throw new Error(
			(data as { error?: string }).error ?? "Failed to load training plan",
		);
	}
	return res.json();
}

export async function refreshTrainingPlan(): Promise<{
	weekKey: string;
	plan: TrainingPlanResponse;
}> {
	const res = await fetch(`${API_BASE}/plan/refresh`, {
		method: "POST",
	});
	const data = await res
		.json()
		.catch(() => ({ error: "Failed to refresh training plan" }));
	if (!res.ok) {
		throw new Error(
			(data as { error?: string }).error ?? "Failed to refresh training plan",
		);
	}
	return data as { weekKey: string; plan: TrainingPlanResponse };
}

// ─── Training state (ADR-0009) ───────────────────────────────────────────────

export async function fetchTrainingNotes(): Promise<TrainingNote[]> {
	const res = await fetch(`${API_BASE}/training-state/notes`, {
		cache: "no-store",
	});
	if (!res.ok) throw new Error("Failed to load Training state");
	const data = (await res.json()) as TrainingNotesResponse;
	return data.notes ?? [];
}

export async function createTrainingNote(
	input: CreateTrainingNoteBody,
): Promise<TrainingNote> {
	const res = await fetch(`${API_BASE}/training-state/notes`, {
		method: "POST",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify(input),
	});
	const data = await res
		.json()
		.catch(() => ({ error: "Failed to add Training note" }));
	if (!res.ok) {
		throw new Error(
			(data as { error?: string }).error ?? "Failed to add Training note",
		);
	}
	return (data as { note: TrainingNote }).note;
}

export async function updateTrainingNote(
	id: string,
	input: UpdateTrainingNoteBody,
): Promise<TrainingNote> {
	const res = await fetch(`${API_BASE}/training-state/notes/${id}`, {
		method: "PATCH",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify(input),
	});
	const data = await res
		.json()
		.catch(() => ({ error: "Failed to update Training note" }));
	if (!res.ok) {
		throw new Error(
			(data as { error?: string }).error ?? "Failed to update Training note",
		);
	}
	return (data as { note: TrainingNote }).note;
}

export async function deleteTrainingNote(id: string): Promise<void> {
	const res = await fetch(`${API_BASE}/training-state/notes/${id}`, {
		method: "DELETE",
	});
	if (!res.ok && res.status !== 404) {
		const data = await res
			.json()
			.catch(() => ({ error: "Failed to delete Training note" }));
		throw new Error(
			(data as { error?: string }).error ?? "Failed to delete Training note",
		);
	}
}

export async function fetchRefreshLog(): Promise<PlanRefreshLogEntry[]> {
	const res = await fetch(`${API_BASE}/training-state/refresh-log`, {
		cache: "no-store",
	});
	if (!res.ok) throw new Error("Failed to load Refresh log");
	const data = (await res.json()) as PlanRefreshLogResponse;
	return data.entries ?? [];
}

export async function updatePlanRefreshSettings(input: {
	enabled: boolean;
}): Promise<PlanRefreshSettings> {
	const res = await fetch(`${API_BASE}/me/settings`, {
		method: "PATCH",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify({ planRefreshEnabled: input.enabled }),
	});
	const data = await res
		.json()
		.catch(() => ({ error: "Failed to update plan refresh settings" }));
	if (!res.ok) {
		throw new Error(
			(data as { error?: string }).error ??
				"Failed to update plan refresh settings",
		);
	}
	return (data as UserSettingsResponse).planRefresh;
}

export async function updateNtfyTopic(topic: string): Promise<string> {
	const res = await fetch(`${API_BASE}/me/settings`, {
		method: "PATCH",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify({ ntfyTopic: topic }),
	});
	const data = await res
		.json()
		.catch(() => ({ error: "Failed to update notification topic" }));
	if (!res.ok) {
		throw new Error(
			(data as { error?: string }).error ??
				"Failed to update notification topic",
		);
	}
	return (data as UserSettingsResponse).waxedChainReminder.ntfyTopic;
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
	const res = await fetch(
		`${API_BASE}/strava/events?page=${page}&perPage=${perPage}`,
	);
	if (!res.ok) {
		const data = await res.json().catch(() => ({ error: "Failed" }));
		throw new Error(
			(data as { error?: string }).error ?? "Failed to fetch Strava events",
		);
	}
	const data = (await res.json()) as StravaEventsPage;
	return data;
}

export async function fetchRouteGpx(routeId: string): Promise<{
	coordinates: ([number, number] | [number, number, number])[];
	gpx: string | null;
}> {
	const res = await fetch(`${API_BASE}/strava/routes/${routeId}/gpx`);
	if (!res.ok) return { coordinates: [], gpx: null };
	const data = (await res.json()) as {
		coordinates?: ([number, number] | [number, number, number])[];
		gpx?: string | null;
	};
	return {
		coordinates: data.coordinates ?? [],
		gpx: data.gpx ?? null,
	};
}

// ─── Wahoo ────────────────────────────────────────────────────────────────────

export interface WahooStatus {
	connected: boolean;
	wahooUserId?: number | null;
	scope?: string;
	webhookEnabled?: boolean | null;
}

export async function fetchWahooStatus(): Promise<WahooStatus> {
	const res = await fetch(`${API_BASE}/wahoo/status`);
	if (!res.ok) return { connected: false };
	return res.json();
}

export async function syncWahooActivities(
	daysBack: number | "all" = 30,
): Promise<{ imported: number; updated: number; skipped: number }> {
	const res = await fetch(`${API_BASE}/wahoo/sync?daysBack=${daysBack}`, {
		method: "POST",
	});
	if (!res.ok) {
		const err = await res.json().catch(() => ({ error: "Sync failed" }));
		throw new Error((err as { error?: string }).error ?? "Sync failed");
	}
	return res.json();
}

export async function disconnectWahoo(): Promise<void> {
	await fetch(`${API_BASE}/wahoo/disconnect`, { method: "DELETE" });
}

export function connectWahoo(): void {
	window.location.href = `${API_BASE}/wahoo/connect`;
}

export async function registerWahooWebhook(): Promise<void> {
	const res = await fetch(`${API_BASE}/wahoo/webhook/register`, {
		method: "POST",
	});
	if (!res.ok) {
		const data = await res.json().catch(() => ({ error: "Failed" }));
		throw new Error(
			(data as { error?: string }).error ?? "Failed to register webhook",
		);
	}
}

export async function unregisterWahooWebhook(): Promise<void> {
	const res = await fetch(`${API_BASE}/wahoo/webhook/register`, {
		method: "DELETE",
	});
	if (!res.ok) {
		const data = await res.json().catch(() => ({ error: "Failed" }));
		throw new Error(
			(data as { error?: string }).error ?? "Failed to unregister webhook",
		);
	}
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

/** Extract a filename from a `Content-Disposition: attachment; filename="…"` header. */
function parseContentDispositionFilename(header: string | null): string | null {
	if (!header) return null;
	const match = /filename\*?=(?:UTF-8'')?"?([^";]+)"?/i.exec(header);
	return match?.[1] ? decodeURIComponent(match[1]) : null;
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

// ─── Health Auto Export ────────────────────────────────────────────────────

export async function fetchHaeStatus(): Promise<{
	configured: boolean;
	lastSyncAt?: string | null;
	healthSource?: HealthSource;
}> {
	const res = await fetch(`${API_BASE}/health-auto-export/status`);
	if (!res.ok) throw new Error("Failed to fetch HAE status");
	return res.json();
}

export async function generateHaeKey(): Promise<{ apiKey: string }> {
	const res = await fetch(`${API_BASE}/health-auto-export/generate-key`, {
		method: "POST",
	});
	if (!res.ok) {
		const err = await res.json().catch(() => ({ error: "Failed" }));
		throw new Error(
			(err as { error?: string }).error ?? "Failed to generate key",
		);
	}
	return res.json();
}

export async function clearHaeSettings(): Promise<void> {
	const res = await fetch(`${API_BASE}/health-auto-export`, {
		method: "DELETE",
	});
	if (!res.ok) {
		const err = await res.json().catch(() => ({ error: "Failed" }));
		throw new Error((err as { error?: string }).error ?? "Failed to clear");
	}
}

export async function updateHealthSource(
	healthSource: HealthSource,
): Promise<HealthAutoExportSettings> {
	const res = await fetch(`${API_BASE}/me/settings`, {
		method: "PATCH",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify({ healthSource }),
	});
	const data = await res
		.json()
		.catch(() => ({ error: "Failed to update health source" }));
	if (!res.ok) {
		throw new Error(
			(data as { error?: string }).error ?? "Failed to update health source",
		);
	}
	return (data as UserSettingsResponse).healthAutoExport;
}

export async function updateAthleteProfile(
	input: UpdateAthleteProfileBody,
): Promise<AthleteProfile> {
	const res = await fetch(`${API_BASE}/me/settings`, {
		method: "PATCH",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify(input),
	});
	const data = await res
		.json()
		.catch(() => ({ error: "Failed to update athlete profile" }));
	if (!res.ok) {
		throw new Error(
			(data as { error?: string }).error ?? "Failed to update athlete profile",
		);
	}
	return (data as UserSettingsResponse).athleteProfile;
}

// ─── Zone overrides ────────────────────────────────────────────────────────

export async function updateZoneOverrides(
	input: UpdateZoneOverridesBody,
): Promise<ZonesResponse> {
	const res = await fetch(`${API_BASE}/me/zones`, {
		method: "PUT",
		headers: { "Content-Type": "application/json" },
		cache: "no-store",
		body: JSON.stringify(input),
	});
	const data = await res
		.json()
		.catch(() => ({ error: "Failed to update zones" }));
	if (!res.ok) {
		throw new Error(
			(data as { error?: string }).error ?? "Failed to update zones",
		);
	}
	return data as ZonesResponse;
}

export async function resetZoneOverrides(): Promise<ZonesResponse> {
	const res = await fetch(`${API_BASE}/me/zones/reset`, {
		method: "POST",
		cache: "no-store",
	});
	const data = await res
		.json()
		.catch(() => ({ error: "Failed to reset zones" }));
	if (!res.ok) {
		throw new Error(
			(data as { error?: string }).error ?? "Failed to reset zones",
		);
	}
	return data as ZonesResponse;
}

// ─── Profile changelog ─────────────────────────────────────────────────────

export interface ProfileChangesResponse {
	entries: ProfileChangeEntry[];
}

export async function fetchProfileChanges(): Promise<ProfileChangeEntry[]> {
	const res = await fetch(`${API_BASE}/me/profile-changes`, {
		cache: "no-store",
	});
	if (!res.ok) throw new Error("Failed to fetch profile changes");
	const data = await res.json();
	return (data as ProfileChangesResponse).entries;
}
