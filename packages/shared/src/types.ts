import type { PlannedSport, WorkoutStepItem } from "./workoutPlan.js";
import type { ZoneOverride } from "./zones.js";

// --- Core activity types ---

export interface ActivityRecord {
	timestamp: Date;
	elapsedSeconds: number;
	power: number | null;
	heartRate: number | null;
	cadence: number | null;
	speed: number | null;
	gradient: number | null;
	lat: number | null;
	lng: number | null;
}

export interface ActivitySummary {
	date: string;
	totalTimerTime: number;
	totalDistanceKm: number | null;
	avgPower: number | null;
	normalizedPower: number | null;
	maxPower: number | null;
	avgHeartRate: number | null;
	maxHeartRate: number | null;
	avgCadence: number | null;
	normalizedCadence: number | null;
	totalWork: number | null;
	peak1minPower: number | null;
	peak5minPower: number | null;
	peak20minPower: number | null;
	/** City where the activity took place, when available (e.g. from Strava). */
	locationCity?: string | null;
	/** State/region where the activity took place, when available. */
	locationState?: string | null;
	/** Country where the activity took place, when available. */
	locationCountry?: string | null;
}

export interface LapMarker {
	startSeconds: number;
	endSeconds: number;
	avgPower: number | null;
	avgHeartRate: number | null;
	avgCadence: number | null;
}

export interface ParsedActivity {
	records: ActivityRecord[];
	summary: ActivitySummary;
	laps: LapMarker[];
}

export interface Interval {
	index: number;
	startSeconds: number;
	endSeconds: number;
	avgPower: number | null;
	normalizedPower: number | null;
	avgHeartRate: number | null;
	avgCadence: number | null;
	normalizedCadence: number | null;
	duration: number;
}

export interface SelectionStats {
	avgPower: number | null;
	normalizedPower: number | null;
	avgHeartRate: number | null;
	avgCadence: number | null;
	normalizedCadence: number | null;
	duration: number;
}

// --- API types ---

/** Serialized record for storage/transport (timestamps as ISO strings) */
export interface StoredRecord {
	timestamp: string;
	elapsedSeconds: number;
	power: number | null;
	heartRate: number | null;
	cadence: number | null;
	speed: number | null;
	gradient: number | null;
	lat: number | null;
	lng: number | null;
}

/** Activity list item returned by GET /api/activities */
export interface ActivityListItem {
	id: string;
	date: string;
	summary: ActivitySummary;
	createdAt: string;
	stravaActivityId?: string | null;
	wahooActivityId?: string | null;
}

/** Full activity returned by GET /api/activities/:id */
export interface StoredActivity {
	id: string;
	date: string;
	summary: ActivitySummary;
	records: StoredRecord[];
	laps: LapMarker[];
	intervals: Interval[];
	intervalMinutes: string;
	customRanges: [number, number][];
	createdAt: string;
	/** Server-persisted markdown ride analysis, if generated. */
	analysis?: string | null;
	/** Server-persisted tool calls that produced the analysis. */
	analysisToolCalls?: UIToolCall[];
	/** Lifecycle of the activity analysis; absent on legacy rows (infer from `analysis`). */
	analysisStatus?: AnalysisStatus;
	/** Why the last analysis attempt failed; set only while `analysisStatus` is `error`. */
	analysisError?: string | null;
	/** Stable Strava activity id when the ride was imported from Strava. */
	stravaActivityId?: string | null;
	/** Managed-description state; null when the ride is not linked to Strava. */
	stravaDescription?: StravaDescriptionState | null;
}

/**
 * Lifecycle of an Activity analysis. The server owns it end to end: an import
 * queues the analysis, the coach runs it with or without a client attached, and
 * the athlete's page only observes the result.
 */
export type AnalysisStatus = "idle" | "queued" | "running" | "done" | "error";

/** POST body for creating an activity */
export interface CreateActivityBody {
	summary: ActivitySummary;
	records: StoredRecord[];
	laps: LapMarker[];
	intervals?: Interval[];
}

// --- Cross-training sessions ---

/**
 * A completed training session that is not a ride — strength, run, swim, yoga —
 * reduced to the summary intervals.icu reports.
 *
 * Summary-only by design: an **Activity** is analysed from per-second records,
 * while these sessions exist to give the coach load, recovery and scheduling
 * context. They are never charted or analysed like a ride.
 */
export interface CrossTrainingSession {
	id: string;
	/** YYYY-MM-DD in the athlete's training timezone. */
	date: string;
	/** "HH:MM" local wall time, when intervals.icu reports one. */
	startTime: string | null;
	/** intervals.icu activity type, e.g. "WeightTraining" or "Run". */
	sport: string;
	name: string;
	/** Moving time in seconds. */
	durationSeconds: number;
	elapsedSeconds: number | null;
	distanceKm: number | null;
	avgHeartRate: number | null;
	maxHeartRate: number | null;
	/** Training load as intervals.icu computed it, when reported. */
	trainingLoad: number | null;
	/** Total kilograms lifted, reported for strength sessions. */
	kgLifted: number | null;
	/** Free-text notes the athlete attached on intervals.icu, when present. */
	description: string | null;
	/** Athlete tags on intervals.icu (e.g. "legs", "push"), when present. */
	tags: string[];
	/** Where the session was imported from, e.g. "intervals-icu". */
	source: string;
	createdAt: string;
}

/** Response body for GET /api/sessions. */
export interface CrossTrainingSessionsResponse {
	sessions: CrossTrainingSession[];
}

/** Stored interval configuration for an activity */
export interface IntervalConfig {
	intervals: Interval[];
	intervalMinutes: string;
	customRanges: [number, number][];
}

/** PATCH body for updating activity intervals */
export interface UpdateIntervalsBody {
	intervals: Interval[];
	intervalMinutes: string;
	customRanges: [number, number][];
}

// --- User settings types ---

export interface WaxedChainReminderSettings {
	enabled: boolean;
	thresholdKm: number;
	ntfyTopic: string;
	accumulatedKm: number;
	remainingKm: number;
	lastNotifiedAt: string | null;
}

export interface UpdateWaxedChainReminderSettingsBody {
	enabled: boolean;
	thresholdKm: number;
	ntfyTopic: string;
}

export interface CoachModelSettings {
	coachModel: string;
}

export interface UpdateCoachModelSettingsBody {
	coachModel: string;
}

export interface UpdateFavoriteModelsBody {
	favoriteModels: string[];
}

export interface OpenwearablesSettings {
	owUserId: string | null;
}

export interface UpdateOpenwearablesSettingsBody {
	owUserId: string;
}

export type HealthSource = "openwearables" | "health_auto_export" | "auto";

export interface HealthAutoExportSettings {
	apiKey: string | null;
	configured: boolean;
	healthSource: HealthSource;
	lastSyncAt: string | null;
}

// --- Training state (ADR-0009) ---

/** The three kinds of Training note. */
export type TrainingNoteType = "constraint" | "feedback" | "narrative";

/** Who wrote a Training note. Athlete-authored notes are never overwritten by the coach. */
export type TrainingNoteAuthor = "coach" | "athlete";

/** One entry of Training state. */
export interface TrainingNote {
	id: string;
	type: TrainingNoteType;
	text: string;
	/** YYYY-MM-DD; the note drops out of the coach prompt after this date. */
	untilDate: string | null;
	/** YYYY-MM-DD the note was written. */
	writtenDate: string;
	author: TrainingNoteAuthor;
	/** Plan week key for narrative notes (one narrative per Plan week). */
	weekKey: string | null;
	createdAt: string;
	updatedAt: string;
}

/** Response body for GET /api/training-state/notes. */
export interface TrainingNotesResponse {
	notes: TrainingNote[];
}

/** Body for POST /api/training-state/notes (athlete hand-written note). */
export interface CreateTrainingNoteBody {
	type: "constraint" | "feedback";
	text: string;
	untilDate?: string | null;
}

/** Body for PATCH /api/training-state/notes/:id. */
export interface UpdateTrainingNoteBody {
	text?: string;
	untilDate?: string | null;
}

/** One entry in the Refresh log: the summary and tool card(s) of a Plan refresh for a Plan week. */
export interface PlanRefreshLogEntry {
	id: string;
	/** ISO week key of the Plan week, e.g. "2026-W50". */
	weekKey: string;
	/** Monday (YYYY-MM-DD) of the Plan week. */
	weekStart: string | null;
	summary: string;
	/** The tool calls the refresh made (the Plan sync card). */
	toolCalls: UIToolCall[];
	createdAt: string;
	updatedAt: string;
}

/** Response body for GET /api/training-state/refresh-log. */
export interface PlanRefreshLogResponse {
	entries: PlanRefreshLogEntry[];
}

// --- Health & stats types ---

export interface SleepStages {
	awakeMinutes: number;
	lightMinutes: number;
	deepMinutes: number;
	remMinutes: number;
}

export interface RecentNight {
	date: string;
	durationMinutes: number;
	durationFormatted: string;
	quality: string | null;
	efficiencyPercent: number | null;
	stages: SleepStages | null;
}

export type HealthMetricStatus = "normal" | "lower" | "higher" | "elevated";

export interface HealthMetric {
	current: number | null;
	trend7d: number | null;
	status: HealthMetricStatus;
}

export interface HealthData {
	rhr: HealthMetric | null;
	hrv: HealthMetric | null;
	respiratoryRate: HealthMetric | null;
	spo2: HealthMetric | null;
	temperature: HealthMetric | null;
	morningHeartRate: HealthMetric | null;
	sleep: {
		recentNights: RecentNight[];
		avgDurationMinutes7d: number | null;
		avgDurationFormatted7d: string | null;
		avgEfficiencyPercent7d: number | null;
		avgStages7d: SleepStages | null;
	} | null;
	bodyComposition: {
		weightKg: number | null;
		asOf: string | null;
	} | null;
}

// Internal shape used by both OW and HAE clients
export interface HealthContext {
	rhr: HealthMetric | null;
	hrv: HealthMetric | null;
	respiratoryRate: HealthMetric | null;
	spo2: HealthMetric | null;
	temperature: HealthMetric | null;
	morningHeartRate: HealthMetric | null;
	sleep: {
		recentNights: Array<{
			date: string;
			durationMinutes: number;
			quality: string | null;
			efficiencyPercent: number | null;
			stages: SleepStages | null;
		}>;
		avgDurationMinutes7d: number | null;
		avgDurationFormatted7d?: string | null;
		avgEfficiencyPercent7d: number | null;
		avgStages7d: SleepStages | null;
	} | null;
	bodyComposition: {
		weightKg: number | null;
		asOf: string | null;
	} | null;
}

export interface ActivityStats {
	count: number;
	totalDurationSeconds: number;
	totalDurationFormatted: string;
	totalDistanceKm: number | null;
	avgPower: number | null;
	normalizedPower: number | null;
	maxPower: number | null;
	avgHeartRate: number | null;
	maxHeartRate: number | null;
	avgCadence: number | null;
	normalizedCadence: number | null;
	peak1minPower: number | null;
	peak5minPower: number | null;
	peak20minPower: number | null;
	totalWork: number | null;
}

// --- Heatmap types ---

export interface HeatmapPoint {
	lat: number;
	lng: number;
}

export interface HeatmapResponse {
	/** Every ride's points, one ride after the other. */
	points: HeatmapPoint[];
	/** Where in `points` each ride begins, so that a client can draw tracks. */
	rideStarts: number[];
}

// --- Trainer chat types ---

// Approximate characters per token used for quick context-size budgeting.
export const APPROX_CHARS_PER_TOKEN = 4;

/**
 * The activity id every general (non-activity) trainer thread is filed under.
 * The web opens `TrainerView` with this id. Threads are throwaway chats: the
 * Plan refresh reads Training state, never a general thread (ADR-0009).
 */
export const GENERAL_ACTIVITY_ID = "general";

/** Default name for a user's general coach-plan thread. */
export const GENERAL_THREAD_NAME = "Cycling Coach Plan";

/** Rough token cost of one image attachment in a provider payload. */
export const APPROX_TOKENS_PER_IMAGE = 1000;

/** Estimate the number of tokens in a text string using a simple heuristic. */
export function estimateContextTokens(text: string): number {
	return Math.ceil(text.length / APPROX_CHARS_PER_TOKEN);
}

/** The kinds of attachments a trainer chat message may reference. */
export type TrainerAttachmentKind = "image";

/**
 * A lightweight reference from a chat message to an attachment.
 * Never carries the bytes — those live server-side (see ADR-0001).
 */
export interface TrainerAttachmentRef {
	id: string;
	kind: TrainerAttachmentKind;
	name: string;
	/** Byte size of the stored attachment. */
	bytes: number;
	/** Pixel dimensions, for aspect-ratio-safe rendering before load. */
	width: number;
	height: number;
	mediaType: string;
}

/** A single persisted trainer chat message */
export interface TrainerMessage {
	id: string;
	role: "user" | "assistant";
	content: string;
	createdAt: string; // ISO-8601
	/** Tool calls attached to this message (only present for assistant messages with tool usage) */
	toolCalls?: UIToolCall[];
	/** Attachment refs on this message (only user messages carry these) */
	attachments?: TrainerAttachmentRef[];
}

/** A thread (conversation) within a trainer chat for an activity */
export interface TrainerThread {
	id: string;
	name: string;
	activityId: string;
	coachModel: string | null;
	createdAt: string;
	updatedAt: string;
	messageCount: number;
	/** Approximate number of tokens in the thread's current context window. */
	contextTokens: number;
}

/** Response body for GET /api/trainer/history/:threadId */
export interface TrainerChatHistory {
	threadId: string; // was activityId
	/** The thread itself: an open thread need not be in the listed ones. */
	thread: TrainerThread;
	messages: TrainerMessage[];
	updatedAt: string;
	/** Cursor for the next (older) page; null when no more history exists. */
	nextCursor: string | null;
	/** True when there are older messages available beyond `messages`. */
	hasMore: boolean;
	/** Total number of messages persisted for the thread (useful to detect partial windows). */
	total: number;
	/**
	 * Stream of a coach run still in flight for this thread, or null. The run
	 * continues on the server when the athlete leaves; a returning client
	 * attaches with this id instead of restarting the generation.
	 */
	activeStreamId: string | null;
}

/** Body returned by POST /api/trainer/attachments */
export interface TrainerAttachment {
	id: string;
	kind: TrainerAttachmentKind;
	name: string;
	bytes: number;
	width: number;
	height: number;
	mediaType: string;
}

/**
 * Body of POST /api/trainer/history/:threadId/messages: finished messages to
 * append to a thread. The server stamps the time.
 */
export interface AppendTrainerMessagesBody {
	messages: Array<
		Pick<TrainerMessage, "id" | "role" | "content" | "toolCalls">
	>;
}

// --- Strava activity descriptions ---

/** How much of the ride the managed description block carries. */
export type StravaDescriptionMode = "off" | "compact" | "detailed";

/** Lifecycle of the managed block on one Strava activity. */
export type StravaDescriptionStatus =
	| "pending"
	| "published"
	| "skipped"
	| "error";

/**
 * One activity from Strava's `GET /athlete/activities` (a summary, not the
 * detail endpoint). Only the fields the matcher uses are typed.
 */
export interface StravaActivityCandidate {
	id: number;
	start_date?: string | null;
	sport_type?: string | null;
	type?: string | null;
}

/** The managed-block state attached to GET /api/activities/:id. */
export interface StravaDescriptionState {
	/** True when the local activity has a Strava activity id. */
	linked: boolean;
	status: StravaDescriptionStatus | "idle";
	renderedText: string | null;
	publishedText: string | null;
	publishedAt: string | null;
	/** Skip reason or publish error, when there is one. */
	error: string | null;
}

/** Preview returned by GET /api/activities/:id/strava-description. */
export interface StravaDescriptionPreview extends StravaDescriptionState {
	stravaActivityId: string | null;
	connected: boolean;
	canWrite: boolean;
	mode: StravaDescriptionMode;
	remoteDescription: string | null;
	/** True when the remote block no longer matches what we published. */
	athleteEdited: boolean;
}

/** Outcome shared by publish and remove. */
export type StravaDescriptionActionResult =
	| "published"
	| "removed"
	| "unchanged"
	| "not_linked"
	| "not_connected"
	| "scope_missing"
	| "not_found"
	| "athlete_edited"
	| "block_incomplete"
	| "too_long"
	| "error";

export interface StravaDescriptionPublishResponse {
	status: StravaDescriptionActionResult;
	text?: string;
	error?: string;
}

/** PATCH /api/me/settings body for the auto-publish mode. */
// --- Strava clubs & events types ---

export interface StravaClub {
	id: number;
	name: string;
	description: string | null;
	sportType: string;
	city: string | null;
	state: string | null;
	country: string | null;
	memberCount: number;
	coverPhoto: string | null;
}

export interface StravaClubEvent {
	id: number;
	clubId: number;
	clubName: string;
	title: string;
	sportType: string;
	description: string | null;
	address: string | null;
	city: string | null;
	state: string | null;
	route: { id: string; name: string } | null;
	organizer: { id: number; name: string } | null;
	participantCount: number | null;
	upcomingOccurrences: string[];
	isPast: boolean;
}

export interface HealthHistoryEntry {
	date: string;
	rhr: number | null;
	hrv: number | null;
	respiratoryRate: number | null;
	spo2: number | null;
	temperature: number | null;
	morningHeartRate: number | null;
	sleepDurationMinutes: number | null;
	sleepEfficiencyPercent: number | null;
	deepMinutes: number | null;
	remMinutes: number | null;
}

// --- Tool system types ---

/**
 * Tools whose calls are silent: no Tool card is rendered and their result only
 * says whether the action was saved (ADR-0009).
 */
export const SILENT_TOOL_NAMES = ["record_training_note"] as const;

export function isSilentToolName(name: string): boolean {
	return (SILENT_TOOL_NAMES as readonly string[]).includes(name);
}

export interface ToolParameter {
	type: "string" | "number" | "boolean" | "array" | "object";
	description: string;
	enum?: string[];
	items?: ToolParameter;
	properties?: Record<string, ToolParameter>;
}

export interface ToolDefinition {
	name: string;
	description: string;
	parameters: {
		type: "object";
		properties: Record<string, ToolParameter>;
		required: string[];
	};
}

export interface ToolCall {
	id: string;
	name: string;
	arguments: Record<string, unknown>;
}

export interface ToolResult {
	id: string;
	name: string;
	content: string;
	display: unknown;
	error?: string;
}

export type UIToolCallStatus = "executing" | "done" | "error";

export interface UIToolCall {
	id: string;
	name: string;
	arguments: Record<string, unknown>;
	status: UIToolCallStatus;
	result?: ToolResult;
}

// Custom stream chunk for tool results. The standard AG-UI tool
// events (TOOL_CALL_START/ARGS/END) are emitted by the underlying
// @tanstack/ai stream layer; TOOL_RESULT is server-emitted so the
// client can pair a tool-call part with the executed tool's display
// payload. Tool results are ephemeral and never persisted.
export type ToolStreamChunk = {
	type: "TOOL_RESULT";
	toolCallId: string;
	toolName: string;
	content: string;
	display: unknown;
	error?: string;
	timestamp: number;
};

export interface ChartHighlight {
	activityId?: string;
	startSeconds: number;
	endSeconds: number;
	label?: string;
	color?: string;
}

export type TrainerStreamChunk = ToolStreamChunk;

// --- Training calendar types ---

/** Connection status of the user's Google Calendar (Calendar connection). */
export interface GoogleCalendarStatus {
	connected: boolean;
	/** The dedicated Training calendar id, once created. */
	calendarId: string | null;
	/** IANA training timezone carried by the Calendar connection. */
	timezone: string | null;
	/** Google Calendar web link to the Training calendar. */
	calendarUrl: string | null;
}

/** One workout in a plan the coach emits for Plan sync. */
export interface PlannedWorkout {
	/** YYYY-MM-DD in the training timezone. */
	date: string;
	/** "HH:MM" wall time in the training timezone; omit for the default. */
	startTime: string | null;
	/** Session length in minutes. */
	durationMinutes: number;
	/** Short label, used as the event title. */
	focus: string;
	/** Optional longer notes shown in the event body. */
	description: string | null;
	/** Sport the workout prescribes; v1 supports cycling only. */
	sport?: PlannedSport | null;
	/** Structured steps. Empty or absent means a prose-only workout. */
	steps?: WorkoutStepItem[] | null;
}

/** One row in a Plan sync result, shown in the tool display. */
export interface CalendarSyncRow {
	date: string;
	startTime: string;
	focus: string;
}

/** Display payload for the add-workouts-to-calendar tool. */
export interface CalendarSyncResult {
	created: CalendarSyncRow[];
	updated: CalendarSyncRow[];
	/** Plan workouts left untouched because the user edited the event in Google. */
	skipped: CalendarSyncRow[];
	/** Plan workouts not scheduled because their start time already passed. */
	notScheduled?: CalendarSyncRow[];
	/** Projection only: athlete edits overwritten by re-asserting the plan. */
	overwritten?: CalendarSyncRow[];
	/** App events deleted because the new plan no longer contains them. */
	deleted: number;
	/** The deleted events themselves, for display. */
	deletedRows?: CalendarSyncRow[];
	/** App events not deleted because the user edited them. */
	skippedEdits: number;
	errors: string[];
}

/** Display payload for the remove-workouts-from-calendar tool. */
export interface CalendarRemovalResult {
	removed: CalendarSyncRow[];
	/** App events not removed because the user edited them. */
	skipped: number;
	filters: {
		fromDate: string | null;
		toDate: string | null;
		focus: string | null;
	};
}

export interface UpdateCalendarTimezoneBody {
	timezone: string;
}

// --- Plan targets (ADR-0005) ---

/** A destination that holds the coach's plan. */
export type PlanTargetId = "google" | "intervalsIcu";

/** Connection + role of one plan target, for Settings and the plan page. */
export interface PlanTargetStatus {
	target: PlanTargetId;
	connected: boolean;
	/** The target the coach reads back and whose athlete edits are honoured. */
	primary: boolean;
	/** Calendar id, athlete id, or null when unknown. */
	detail: string | null;
}

/** Per-target outcome of one Plan sync. */
export interface PlanTargetSyncResult extends CalendarSyncResult {
	target: PlanTargetId;
}

/** Display payload for the sync_training_plan tool: one entry per target. */
export interface PlanSyncResult {
	targets: PlanTargetSyncResult[];
	/** The target that owns the plan; its outcome is the one that counts. */
	primary: PlanTargetId | null;
	/** Aggregate problems across targets, for the coach's reply. */
	errors: string[];
}

/** Per-target outcome of one removal. */
export interface PlanTargetRemovalResult {
	target: PlanTargetId;
	removed: CalendarSyncRow[];
	skipped: number;
	/** Projection only: athlete edits the removal overwrote, for the report. */
	overwritten: CalendarSyncRow[];
}

/** Display payload for the remove_planned_workouts tool. */
export interface PlanRemovalResult {
	targets: PlanTargetRemovalResult[];
	filters: {
		fromDate: string | null;
		toDate: string | null;
		focus: string | null;
	};
}

// --- IntervalsIcu connection ---

export type IntervalsIcuBackfillStatus = "idle" | "running" | "done" | "error";

/** Progress of an opt-in history import (backfill). */
export interface IntervalsIcuBackfill {
	status: IntervalsIcuBackfillStatus;
	imported: number;
	failed: number;
	/** Requested window in days; null when the run predates this field. */
	days: number | null;
	startedAt: string | null;
	finishedAt: string | null;
	error: string | null;
}

/** Connection status for the IntervalsIcu settings card. */
export interface IntervalsIcuStatus {
	connected: boolean;
	athleteId: string | null;
	athleteName: string | null;
	/** True when the stored key last worked; null when untested. */
	keyValid: boolean | null;
	backfill: IntervalsIcuBackfill;
	/** Last successful activity sync (ISO), for the settings card. */
	lastSyncAt: string | null;
}

/** POST body for connecting IntervalsIcu with a personal API key. */
export interface ConnectIntervalsIcuBody {
	apiKey: string;
	timezone: string;
	/**
	 * Days of history to import after connecting. Null or 0 imports nothing;
	 * the run happens in the background with progress in Settings.
	 */
	backfillDays?: number | null;
}

/** POST body for importing a chosen history window on an existing connection. */
export interface StartIntervalsIcuBackfillBody {
	/** Days back from today, e.g. 90, 365 or 1825. */
	days: number;
}

/** iGPSPORT device mirror status. The password is never sent back. */
export interface IgpsportStatus {
	connected: boolean;
	username: string | null;
	/** False once iGPSPORT rejected the stored sign-in; null when unconnected. */
	credentialsValid: boolean | null;
	/** Last clean mirror pass (UTC), for the settings card. */
	lastSyncAt: string | null;
	lastError: string | null;
}

/** POST body for connecting iGPSPORT with the athlete's own sign-in. */
export interface ConnectIgpsportBody {
	username: string;
	password: string;
}

/** Outcome of one iGPSPORT mirror pass. */
export interface IgpsportSyncResult {
	created: number;
	updated: number;
	removed: number;
	unchanged: number;
	/** Planned rides left out because they have no usable structured steps. */
	unsupported: string[];
	errors: string[];
}

/** The athlete's training timezone, shared by every plan target. */
export interface TrainingTimezoneResponse {
	timezone: string | null;
}

/** Outcome of the most recent Plan refresh for the user. */
export type PlanRefreshStatus = "never" | "success" | "error";

/** Weekly Plan refresh settings (the scheduled Plan refresh). */
export interface PlanRefreshSettings {
	/** Whether the weekly Plan refresh runs automatically. */
	enabled: boolean;
	/** ISO week key of the Plan week most recently refreshed, e.g. "2026-W40". */
	refreshedWeek: string | null;
	/** When the last Plan refresh completed. */
	refreshedAt: string | null;
	/** Outcome of the last Plan refresh. */
	lastStatus: PlanRefreshStatus;
	/** Error detail from the last failed refresh, if any. */
	lastError: string | null;
}

/** One upcoming planned workout projected from the primary plan target. */
export interface PlanWorkout {
	id: string;
	/** YYYY-MM-DD in the training timezone. */
	date: string;
	/** "HH:MM" wall time in the training timezone. */
	startTime: string;
	/** Session length in minutes. */
	durationMinutes: number;
	/** Short label (the event title without the app prefix). */
	focus: string;
	/** Optional session notes from the event body. */
	description: string | null;
	/** True when the athlete edited the event after the last sync. */
	edited: boolean;
	/** Sport the workout prescribes. */
	sport: PlannedSport;
	/** Structured steps, empty for a prose-only workout. */
	steps: WorkoutStepItem[];
	/** Which plan target this workout was read from. */
	target: PlanTargetId;
}

/** Response body for GET /api/plan. */
export interface TrainingPlanResponse {
	connected: boolean;
	timezone: string | null;
	workouts: PlanWorkout[];
	/** Wall-clock "today" (YYYY-MM-DD) in the training timezone. */
	today: string | null;
	/** The target the plan was read from. */
	primary: PlanTargetId | null;
	/** Every connected plan target, primary flagged. */
	targets: PlanTargetStatus[];
}

// --- Athlete profile types ---

export interface AthleteProfile {
	ftp: number | null;
	maxHr: number | null;
	goalEventDate: string | null;
	goalEventName: string | null;
	goalDescription: string | null;
	weeklyHours: number | null;
	focusAreas: string[];
	location: string | null;
}

export interface UpdateAthleteProfileBody {
	ftp?: number | null;
	maxHr?: number | null;
	goalEventDate?: string | null;
	goalEventName?: string | null;
	goalDescription?: string | null;
	weeklyHours?: number | null;
	focusAreas?: string[];
	location?: string | null;
}

// --- Zone override types ---

/** Body for PUT /me/zones — replace the full override array for one side. */
export interface UpdateZoneOverridesBody {
	powerZones?: ZoneOverride[];
	hrZones?: ZoneOverride[];
}

// --- Profile changelog types ---

/** Who or what authored a profile/zone change. */
export type ProfileChangeSource =
	| "manual"
	| "update_profile"
	| "set_zones"
	| "reset_zones";

/** Human-readable label for a change source, shown in the changelog UI. */
export const PROFILE_CHANGE_SOURCE_LABELS: Record<ProfileChangeSource, string> =
	{
		manual: "You",
		update_profile: "Trainer",
		set_zones: "Trainer (zones)",
		reset_zones: "Trainer (reset)",
	};

/**
 * One logical update event (per Q16b). `changes` is a JSON diff keyed by field
 * name with `{old, new}` entries. `source` identifies who/what authored it.
 */
export interface ProfileChangeEntry {
	id: string;
	/** ISO timestamp of the change. */
	createdAt: string;
	/** Who/what authored the change. */
	source: ProfileChangeSource;
	/** JSON diff like `{ ftp: { old: 250, new: 260 }, powerZones: { old: [...], new: [...] } }`. */
	changes: Record<string, { old: unknown; new: unknown }>;
}
