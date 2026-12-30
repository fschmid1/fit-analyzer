import type {
	ActivityListItem,
	ActivitySummary,
	AnalysisStatus,
	AthleteEstimatesResponse,
	CheckinKind,
	CheckinPushStatus,
	CheckinPushTarget,
	CheckinStatus,
	CoachCheckin,
	CoachCheckinsResponse,
	CoachVerbosity,
	CrossTrainingSession,
	GoogleCalendarStatus,
	HealthMetricStatus,
	HealthSyncBody,
	HealthSyncStatus,
	HeatmapResponse,
	IgpsportStatus,
	IgpsportSyncResult,
	IntervalsIcuBackfillStatus,
	IntervalsIcuStatus,
	IntervalsIcuSyncResult,
	ModelEntry,
	PlanRefreshLogEntry,
	PlanRefreshStatus,
	PlanTargetId,
	PlannedSport,
	ProfileChangeSource,
	ProfileChangesResponse,
	Provider,
	RouteGpxResponse,
	StatsResponse,
	StoredActivity,
	StravaDescriptionActionResult,
	StravaDescriptionMode,
	StravaDescriptionPreview,
	StravaDescriptionPublishResponse,
	StravaDescriptionState,
	StravaDescriptionStatus,
	StravaEventsPage,
	StravaStatus,
	SyncResult,
	TodayPlanStatus,
	TodayResponse,
	TrainerAttachment,
	TrainerChatHistory,
	TrainerMessage,
	TrainerThread,
	TrainingNote,
	TrainingNoteAuthor,
	TrainingNoteType,
	TrainingPlanResponse,
	UIToolCall,
	UIToolCallStatus,
	UserInfo,
	UserSettingsResponse,
	WahooStatus,
	WorkoutStepKind,
	WorkoutTargetMetric,
	ZonesResponse,
} from "@fit-analyzer/shared";
import type { FinishReason } from "./lib/trainerStreamEmitter.js";

/**
 * Examples of every shared type the iOS app decodes, exported as test fixtures
 * by iosContract.test.ts. Their types are what makes contract drift fail: a new
 * field or enum value does not typecheck until it is added here, and then the
 * Swift tests fail until the Swift model has it.
 */

/** Leaves: nothing below them to complete. */
type Fixed = string | number | boolean | null | undefined;

/** T with every optional field present, at every level. */
type Complete<T> = unknown extends T
	? T
	: T extends Fixed
		? T
		: T extends [unknown, ...unknown[]]
			? T
			: T extends (infer Item)[]
				? Complete<Item>[]
				: {
						[K in keyof T]-?: Complete<Exclude<T[K], undefined>>;
					};

type OptionalKeys<T> = {
	[K in keyof T]-?: Record<never, never> extends Pick<T, K> ? K : never;
}[keyof T];

/** T with every optional field absent and every nullable one null. */
type Sparse<T> = unknown extends T
	? T
	: T extends Fixed
		? T
		: T extends [unknown, ...unknown[]]
			? T
			: T extends (infer Item)[]
				? Sparse<Item>[]
				: {
						[K in Exclude<keyof T, OptionalKeys<T>>]: null extends T[K]
							? null
							: Sparse<T[K]>;
					};

type Cases<T> = [Complete<T>, Sparse<T>, ...(Complete<T> | Sparse<T>)[]];

const ISO = "2026-03-14T08:30:00.000Z";
const SQLITE = "2026-03-14 08:30:00";

const summary: Complete<ActivitySummary> = {
	date: "2026-03-14",
	totalTimerTime: 3600.5,
	totalDistanceKm: 32.4,
	avgPower: 201.5,
	normalizedPower: 219,
	maxPower: 640,
	avgHeartRate: 145,
	maxHeartRate: 178,
	avgCadence: 87.5,
	normalizedCadence: 90,
	totalWork: 725,
	peak1minPower: 380,
	peak5minPower: 301,
	peak20minPower: 262,
	locationCity: "Freiburg",
	locationState: "BW",
	locationCountry: "Germany",
};

const sparseSummary: Sparse<ActivitySummary> = {
	date: "2026-03-14",
	totalTimerTime: 0,
	totalDistanceKm: null,
	avgPower: null,
	normalizedPower: null,
	maxPower: null,
	avgHeartRate: null,
	maxHeartRate: null,
	avgCadence: null,
	normalizedCadence: null,
	totalWork: null,
	peak1minPower: null,
	peak5minPower: null,
	peak20minPower: null,
};

const toolCall: Complete<UIToolCall> = {
	id: "call-1",
	name: "training_load",
	arguments: { days: 42, nested: { flags: [true, null, 1.5, "x"] } },
	status: "done",
	result: {
		id: "call-1",
		name: "training_load",
		content: "Current CTL (fitness): 51",
		display: { days: 42, ctl: [50, 51.2], current: { form: "fresh" } },
		error: "Partial data",
	},
};

const sparseToolCall: Sparse<UIToolCall> = {
	id: "call-2",
	name: "web_fetch",
	arguments: {},
	status: "executing",
};

const attachment: Complete<TrainerAttachment> = {
	id: "attachment-1",
	kind: "image",
	name: "power.jpg",
	bytes: 20480,
	width: 1600,
	height: 900,
	mediaType: "image/jpeg",
};

const messages: Cases<TrainerMessage> = [
	{
		id: "message-1",
		role: "user",
		content: "How was this ride?",
		createdAt: ISO,
		toolCalls: [toolCall],
		attachments: [attachment],
	},
	{ id: "message-2", role: "assistant", content: "Good.", createdAt: ISO },
];

const threads: Cases<TrainerThread> = [
	{
		id: "thread-1",
		name: "Cycling Coach Plan",
		activityId: "general",
		coachModel: "z-ai/glm-5.2",
		createdAt: SQLITE,
		updatedAt: SQLITE,
		messageCount: 2,
		contextTokens: 1200,
	},
	{
		id: "thread-2",
		name: "Thread 1",
		activityId: "activity-1",
		coachModel: null,
		createdAt: SQLITE,
		updatedAt: SQLITE,
		messageCount: 0,
		contextTokens: 0,
	},
];

const stravaDescription: Complete<StravaDescriptionState> = {
	linked: true,
	status: "published",
	renderedText: "4×8 min @ 240 W",
	publishedText: "4×8 min @ 240 W",
	publishedAt: ISO,
	error: "Strava said no",
};

const checkins: Cases<CoachCheckin> = [
	{
		id: "checkin-1",
		kind: "ride_debrief",
		title: "Ride debrief",
		body: "**Strong** finish.",
		toolCalls: [toolCall],
		subject: { type: "ride", rideKey: "strava:123" },
		status: "unread",
		pushStatus: "sent",
		pushedAt: ISO,
		pushError: "timeout",
		createdAt: ISO,
		localDate: "2026-03-14",
		activityId: "activity-1",
		action: { label: "Open ride", to: "/activity/activity-1" },
	},
	{
		id: "checkin-2",
		kind: "readiness",
		title: "Readiness",
		body: "Take it easy.",
		toolCalls: [],
		subject: { type: "date", date: "2026-03-14" },
		status: "read",
		pushStatus: "none",
		pushedAt: null,
		pushError: null,
		createdAt: ISO,
		localDate: "2026-03-14",
		activityId: null,
		action: null,
	},
];

const metric = { current: 52.5, trend7d: 50.1, status: "higher" } as const;
const emptyMetric = { current: null, trend7d: null, status: "normal" } as const;
const stages = {
	awakeMinutes: 20,
	lightMinutes: 240.5,
	deepMinutes: 80,
	remMinutes: 95,
};

type TypeExamples = {
	ActivityListItem: Cases<ActivityListItem>;
	StoredActivity: Cases<StoredActivity>;
	CrossTrainingSession: Cases<CrossTrainingSession>;
	TrainingNote: Cases<TrainingNote>;
	PlanRefreshLogEntry: Cases<PlanRefreshLogEntry>;
	StatsResponse: Cases<StatsResponse>;
	HeatmapResponse: Cases<HeatmapResponse>;
	TrainerAttachment: Cases<TrainerAttachment>;
	TrainerMessage: Cases<TrainerMessage>;
	TrainerThread: Cases<TrainerThread>;
	TrainerChatHistory: Cases<TrainerChatHistory>;
	StravaDescriptionPreview: Cases<StravaDescriptionPreview>;
	StravaDescriptionPublishResponse: Cases<StravaDescriptionPublishResponse>;
	StravaEventsPage: Cases<StravaEventsPage>;
	RouteGpxResponse: Cases<RouteGpxResponse>;
	StravaStatus: Cases<StravaStatus>;
	WahooStatus: Cases<WahooStatus>;
	HealthSyncBody: Cases<HealthSyncBody>;
	HealthSyncStatus: Cases<HealthSyncStatus>;
	SyncResult: Cases<SyncResult>;
	GoogleCalendarStatus: Cases<GoogleCalendarStatus>;
	IntervalsIcuStatus: Cases<IntervalsIcuStatus>;
	IntervalsIcuSyncResult: Cases<IntervalsIcuSyncResult>;
	IgpsportStatus: Cases<IgpsportStatus>;
	IgpsportSyncResult: Cases<IgpsportSyncResult>;
	TrainingPlanResponse: Cases<TrainingPlanResponse>;
	TodayResponse: Cases<TodayResponse>;
	UserInfo: Cases<UserInfo>;
	UserSettingsResponse: Cases<UserSettingsResponse>;
	AthleteEstimatesResponse: Cases<AthleteEstimatesResponse>;
	ZonesResponse: Cases<ZonesResponse>;
	ProfileChangesResponse: Cases<ProfileChangesResponse>;
	CoachCheckin: Cases<CoachCheckin>;
	CoachCheckinsResponse: Cases<CoachCheckinsResponse>;
	ModelEntry: Cases<ModelEntry>;
};

export const typeExamples: TypeExamples = {
	ActivityListItem: [
		{
			id: "activity-1",
			date: "2026-03-14",
			summary,
			createdAt: SQLITE,
			stravaActivityId: "123",
			wahooActivityId: "456",
		},
		{
			id: "activity-2",
			date: "2026-03-13",
			summary: sparseSummary,
			createdAt: SQLITE,
		},
	],
	StoredActivity: [
		{
			id: "activity-1",
			date: "2026-03-14",
			summary,
			records: [
				{
					timestamp: ISO,
					elapsedSeconds: 0.5,
					power: 200,
					heartRate: 140,
					cadence: 88,
					speed: 32.4,
					gradient: -1.5,
					lat: 47.99,
					lng: 7.84,
				},
			],
			laps: [
				{
					startSeconds: 0,
					endSeconds: 600.5,
					avgPower: 210,
					avgHeartRate: 145,
					avgCadence: 90,
				},
			],
			intervals: [
				{
					index: 1,
					startSeconds: 60,
					endSeconds: 540,
					avgPower: 240,
					normalizedPower: 243,
					avgHeartRate: 160,
					avgCadence: 92,
					normalizedCadence: 93,
					duration: 480,
				},
			],
			intervalMinutes: "8",
			customRanges: [[60, 540.5]],
			createdAt: SQLITE,
			analysis: "## Overview",
			analysisToolCalls: [toolCall],
			analysisStatus: "done",
			analysisError: "Coach run failed",
			stravaActivityId: "123",
			stravaDescription,
		},
		{
			id: "activity-2",
			date: "2026-03-13",
			summary: sparseSummary,
			records: [
				{
					timestamp: ISO,
					elapsedSeconds: 0,
					power: null,
					heartRate: null,
					cadence: null,
					speed: null,
					gradient: null,
					lat: null,
					lng: null,
				},
			],
			laps: [
				{
					startSeconds: 0,
					endSeconds: 600,
					avgPower: null,
					avgHeartRate: null,
					avgCadence: null,
				},
			],
			intervals: [
				{
					index: 1,
					startSeconds: 0,
					endSeconds: 60,
					avgPower: null,
					normalizedPower: null,
					avgHeartRate: null,
					avgCadence: null,
					normalizedCadence: null,
					duration: 60,
				},
			],
			intervalMinutes: "",
			customRanges: [],
			createdAt: SQLITE,
		},
	],
	CrossTrainingSession: [
		{
			id: "session-1",
			date: "2026-03-14",
			startTime: "18:15",
			sport: "WeightTraining",
			name: "Legs",
			durationSeconds: 3000,
			elapsedSeconds: 3300,
			distanceKm: 5.2,
			avgHeartRate: 110,
			maxHeartRate: 150,
			trainingLoad: 41.5,
			kgLifted: 5200.5,
			description: "Squats",
			tags: ["legs"],
			source: "intervals-icu",
			createdAt: SQLITE,
		},
		{
			id: "session-2",
			date: "2026-03-13",
			startTime: null,
			sport: "Yoga",
			name: "Yoga",
			durationSeconds: 1800,
			elapsedSeconds: null,
			distanceKm: null,
			avgHeartRate: null,
			maxHeartRate: null,
			trainingLoad: null,
			kgLifted: null,
			description: null,
			tags: [],
			source: "intervals-icu",
			createdAt: SQLITE,
		},
	],
	TrainingNote: [
		{
			id: "note-1",
			type: "narrative",
			text: "Build week.",
			untilDate: "2026-03-21",
			writtenDate: "2026-03-14",
			author: "coach",
			weekKey: "2026-W11",
			createdAt: SQLITE,
			updatedAt: SQLITE,
		},
		{
			id: "note-2",
			type: "constraint",
			text: "No riding on Mondays.",
			untilDate: null,
			writtenDate: "2026-03-14",
			author: "athlete",
			weekKey: null,
			createdAt: SQLITE,
			updatedAt: SQLITE,
		},
	],
	PlanRefreshLogEntry: [
		{
			id: "refresh-1",
			weekKey: "2026-W11",
			weekStart: "2026-03-09",
			summary: "Three rides.",
			toolCalls: [toolCall],
			createdAt: SQLITE,
			updatedAt: SQLITE,
		},
		{
			id: "refresh-2",
			weekKey: "2026-W10",
			weekStart: null,
			summary: "Rest.",
			toolCalls: [sparseToolCall],
			createdAt: SQLITE,
			updatedAt: SQLITE,
		},
	],
	StatsResponse: [
		{
			health: {
				rhr: metric,
				hrv: metric,
				respiratoryRate: metric,
				spo2: metric,
				temperature: metric,
				morningHeartRate: metric,
				sleep: {
					recentNights: [
						{
							date: "2026-03-14",
							durationMinutes: 435.5,
							durationFormatted: "7h 15m",
							quality: "good",
							efficiencyPercent: 91.5,
							stages,
						},
						{
							date: "2026-03-13",
							durationMinutes: 400,
							durationFormatted: "6h 40m",
							quality: null,
							efficiencyPercent: null,
							stages: null,
						},
					],
					avgDurationMinutes7d: 430.2,
					avgDurationFormatted7d: "7h 10m",
					avgEfficiencyPercent7d: 90.4,
					avgStages7d: stages,
				},
				bodyComposition: { weightKg: 71.4, asOf: "2026-03-14" },
			},
			activityStats: {
				count: 4,
				totalDurationSeconds: 14400.5,
				totalDurationFormatted: "4h 0m",
				totalDistanceKm: 120.5,
				avgPower: 190,
				normalizedPower: 210,
				maxPower: 700,
				avgHeartRate: 140,
				maxHeartRate: 181,
				avgCadence: 86,
				normalizedCadence: 89,
				peak1minPower: 400,
				peak5minPower: 310,
				peak20minPower: 270,
				totalWork: 2900,
			},
			lastSyncAt: ISO,
			history: [
				{
					date: "2026-03-14",
					rhr: 48,
					hrv: 71.5,
					respiratoryRate: 14.2,
					spo2: 97.5,
					temperature: 36.4,
					morningHeartRate: 51,
					sleepDurationMinutes: 435,
					sleepEfficiencyPercent: 91.5,
					deepMinutes: 80,
					remMinutes: 95,
				},
			],
			estimatedFtp: 256,
			estimatedVo2max: 54.3,
		},
		{
			health: null,
			activityStats: {
				count: 0,
				totalDurationSeconds: 0,
				totalDurationFormatted: "0m",
				totalDistanceKm: null,
				avgPower: null,
				normalizedPower: null,
				maxPower: null,
				avgHeartRate: null,
				maxHeartRate: null,
				avgCadence: null,
				normalizedCadence: null,
				peak1minPower: null,
				peak5minPower: null,
				peak20minPower: null,
				totalWork: null,
			},
			lastSyncAt: null,
			history: [
				{
					date: "2026-03-14",
					rhr: null,
					hrv: null,
					respiratoryRate: null,
					spo2: null,
					temperature: null,
					morningHeartRate: null,
					sleepDurationMinutes: null,
					sleepEfficiencyPercent: null,
					deepMinutes: null,
					remMinutes: null,
				},
			],
			estimatedFtp: null,
			estimatedVo2max: null,
		},
		{
			health: {
				rhr: emptyMetric,
				hrv: null,
				respiratoryRate: null,
				spo2: null,
				temperature: null,
				morningHeartRate: null,
				sleep: {
					recentNights: [],
					avgDurationMinutes7d: null,
					avgDurationFormatted7d: null,
					avgEfficiencyPercent7d: null,
					avgStages7d: null,
				},
				bodyComposition: { weightKg: null, asOf: null },
			} as unknown as Complete<StatsResponse>["health"],
			activityStats: {
				count: 1,
				totalDurationSeconds: 60,
				totalDurationFormatted: "1m",
				totalDistanceKm: 1,
				avgPower: 1,
				normalizedPower: 1,
				maxPower: 1,
				avgHeartRate: 1,
				maxHeartRate: 1,
				avgCadence: 1,
				normalizedCadence: 1,
				peak1minPower: 1,
				peak5minPower: 1,
				peak20minPower: 1,
				totalWork: 1,
			},
			lastSyncAt: null,
			history: [],
			estimatedFtp: null,
			estimatedVo2max: null,
		},
	],
	HeatmapResponse: [
		{ points: [{ lat: 47.99, lng: 7.84 }], rideStarts: [0] },
		{ points: [], rideStarts: [] },
	],
	TrainerAttachment: [attachment, attachment],
	TrainerMessage: messages,
	TrainerThread: threads,
	TrainerChatHistory: [
		{
			threadId: "thread-1",
			thread: threads[0] as Complete<TrainerThread>,
			messages: [messages[0]],
			updatedAt: SQLITE,
			nextCursor: "cursor-1",
			hasMore: true,
			total: 12,
			activeStreamId: "stream-1",
		},
		{
			threadId: "thread-2",
			thread: threads[1],
			messages: [messages[1]],
			updatedAt: SQLITE,
			nextCursor: null,
			hasMore: false,
			total: 1,
			activeStreamId: null,
		},
	],
	StravaDescriptionPreview: [
		{
			...stravaDescription,
			stravaActivityId: "123",
			connected: true,
			canWrite: true,
			mode: "compact",
			remoteDescription: "Morning ride",
			athleteEdited: true,
		},
		{
			linked: false,
			status: "idle",
			renderedText: null,
			publishedText: null,
			publishedAt: null,
			error: null,
			stravaActivityId: null,
			connected: false,
			canWrite: false,
			mode: "off",
			remoteDescription: null,
			athleteEdited: false,
		},
	],
	StravaDescriptionPublishResponse: [
		{ status: "error", text: "4×8 min @ 240 W", error: "Strava said no" },
		{ status: "unchanged" },
	],
	StravaEventsPage: [
		{
			events: [
				{
					id: 1,
					clubId: 2,
					clubName: "RSV",
					title: "Sunday ride",
					sportType: "Ride",
					description: "Easy pace",
					address: "Main St 1",
					city: "Freiburg",
					state: "BW",
					route: { id: "3141592653589793238", name: "Loop" },
					organizer: { id: 3, name: "Alex" },
					participantCount: 12,
					upcomingOccurrences: ["2026-03-15T08:00:00Z"],
					isPast: false,
				},
			],
			hasMore: true,
			total: 30,
		},
		{
			events: [
				{
					id: 2,
					clubId: 2,
					clubName: "RSV",
					title: "Old ride",
					sportType: "Ride",
					description: null,
					address: null,
					city: null,
					state: null,
					route: null,
					organizer: null,
					participantCount: null,
					upcomingOccurrences: [],
					isPast: true,
				},
			],
			hasMore: false,
			total: 1,
		},
	],
	RouteGpxResponse: [
		{
			coordinates: [
				[47.99, 7.84, 278.5],
				[47.98, 7.85],
			],
			gpx: "<gpx/>",
		},
		{ coordinates: [], gpx: null },
	],
	StravaStatus: [
		{
			connected: true,
			athleteId: 42,
			scope: "read,activity:write",
			canWrite: true,
		},
		{ connected: false },
	],
	WahooStatus: [
		{
			connected: true,
			wahooUserId: 42,
			scope: "workouts_read",
			webhookEnabled: true,
		},
		{ connected: false },
	],
	HealthSyncBody: [
		{
			days: [
				{
					date: "2026-03-14",
					restingHeartRate: 52,
					sleepHeartRate: 48.4,
					morningHeartRate: 46,
					hrvMs: 71.5,
					respiratoryRate: 14.2,
					spo2: 97.5,
					temperatureC: null,
					weightKg: 71.4,
					sleep: {
						durationMinutes: 435,
						inBedMinutes: 470.5,
						stages,
						start: "2026-03-13T22:10:00.000Z",
						end: "2026-03-14T06:00:30.000Z",
					},
					cleared: ["temperatureC"],
				},
				{
					date: "2026-03-13",
					restingHeartRate: null,
					sleepHeartRate: null,
					morningHeartRate: null,
					hrvMs: null,
					respiratoryRate: null,
					spo2: null,
					temperatureC: 35.9,
					weightKg: null,
					sleep: null,
					cleared: [
						"restingHeartRate",
						"sleepHeartRate",
						"morningHeartRate",
						"hrvMs",
						"respiratoryRate",
						"spo2",
						"weightKg",
						"sleep",
					],
				},
			],
			workouts: [
				{
					id: "7b1f3c0e-6f0a-4b0e-9d1c-2a5d8c1e4f60",
					sport: "Run",
					date: "2026-03-13",
					startTime: "18:15",
					durationSeconds: 1800.5,
					elapsedSeconds: 1900,
					distanceKm: 5.25,
					avgHeartRate: 151,
					maxHeartRate: 172,
				},
			],
			deletedWorkoutIds: ["0d4b1a52-3c5e-4f77-8a10-9b6e7c2d3f41"],
		},
		{
			days: [
				{
					date: "2026-03-14",
					restingHeartRate: null,
					sleepHeartRate: null,
					morningHeartRate: null,
					hrvMs: null,
					respiratoryRate: null,
					spo2: null,
					temperatureC: null,
					weightKg: null,
					sleep: null,
				},
			],
			workouts: [
				{
					id: "7b1f3c0e-6f0a-4b0e-9d1c-2a5d8c1e4f60",
					sport: "WeightTraining",
					date: "2026-03-13",
					startTime: "18:15",
					durationSeconds: 1800,
					elapsedSeconds: 1800,
					distanceKm: null,
					avgHeartRate: null,
					maxHeartRate: null,
				},
			],
			deletedWorkoutIds: [],
		},
	],
	HealthSyncStatus: [
		{ lastSyncAt: ISO, newestDate: "2026-03-14" },
		{ lastSyncAt: null, newestDate: null },
	],
	SyncResult: [
		{ imported: 2, updated: 1, skipped: 3, failed: 1, rateLimited: true },
		{ imported: 0, updated: 0 },
	],
	GoogleCalendarStatus: [
		{
			connected: true,
			calendarId: "calendar-1",
			timezone: "Europe/Berlin",
			calendarUrl: "https://calendar.google.com/calendar/r?cid=calendar-1",
		},
		{ connected: false, calendarId: null, timezone: null, calendarUrl: null },
	],
	IntervalsIcuStatus: [
		{
			connected: true,
			athleteId: "i42",
			athleteName: "Alex",
			keyValid: true,
			backfill: {
				status: "error",
				imported: 5,
				failed: 1,
				days: 90,
				startedAt: ISO,
				finishedAt: ISO,
				error: "Rate limited",
			},
			lastSyncAt: ISO,
		},
		{
			connected: false,
			athleteId: null,
			athleteName: null,
			keyValid: null,
			backfill: {
				status: "idle",
				imported: 0,
				failed: 0,
				days: null,
				startedAt: null,
				finishedAt: null,
				error: null,
			},
			lastSyncAt: null,
		},
	],
	IntervalsIcuSyncResult: [
		{
			imported: 1,
			updated: 2,
			sessionsImported: 3,
			sessionsUpdated: 4,
			skipped: 5,
			failed: 1,
			errors: ["i1: timeout"],
		},
		{
			imported: 0,
			updated: 0,
			sessionsImported: 0,
			sessionsUpdated: 0,
			skipped: 0,
			failed: 0,
			errors: [],
		},
	],
	IgpsportStatus: [
		{
			connected: true,
			username: "rider@example.com",
			credentialsValid: true,
			lastSyncAt: ISO,
			lastError: "timeout",
		},
		{
			connected: false,
			username: null,
			credentialsValid: null,
			lastSyncAt: null,
			lastError: null,
		},
	],
	IgpsportSyncResult: [
		{
			created: 1,
			updated: 2,
			removed: 3,
			unchanged: 4,
			unsupported: ["Free ride"],
			errors: ["timeout"],
		},
		{
			created: 0,
			updated: 0,
			removed: 0,
			unchanged: 0,
			unsupported: [],
			errors: [],
		},
	],
	TodayResponse: [
		{
			date: "2026-03-14",
			timezone: "Europe/Berlin",
			plan: {
				status: "ready",
				workouts: [
					{
						id: "workout-1",
						title: "Threshold",
						sport: "Ride",
						startTime: "17:00",
						durationMinutes: 90,
						target: "4 × 8 min @ 247–273 W",
					},
				],
				tomorrow: [
					{
						id: "workout-2",
						title: "Yoga",
						sport: "Yoga",
						startTime: "07:30",
						durationMinutes: 30,
						target: "30 min @ 60% LTHR",
					},
				],
			},
			load: { ctl: 52.4, atl: 61.2, tsb: -8.8, form: "balanced" },
			readiness: {
				asOf: "2026-03-14",
				rhr: { current: 48, trend7d: 47, status: "normal" },
				hrv: { current: 62, trend7d: 71, status: "lower" },
				sleep: {
					date: "2026-03-14",
					durationMinutes: 452,
					avgDurationMinutes7d: 431.5,
				},
			},
			unreadCheckins: 2,
		},
		{
			date: "2026-03-14",
			timezone: null,
			plan: {
				status: "not_connected",
				workouts: [
					{
						id: "workout-3",
						title: "Strength",
						sport: "WeightTraining",
						startTime: "17:00",
						durationMinutes: 45,
						target: null,
					},
				],
				tomorrow: [],
			},
			load: null,
			readiness: null,
			unreadCheckins: 0,
		},
	],
	TrainingPlanResponse: [
		{
			connected: true,
			timezone: "Europe/Berlin",
			workouts: [
				{
					id: "workout-1",
					date: "2026-03-15",
					startTime: "17:00",
					durationMinutes: 90,
					focus: "Threshold",
					description: "Stay seated.",
					edited: true,
					sport: "Ride",
					steps: [
						{
							kind: "warmup",
							durationMinutes: 15,
							target: {
								metric: "power",
								pct: 60,
								range: { low: 55, high: 65 },
							},
							note: "Spin easy",
						},
						{
							repeat: 4,
							steps: [
								{
									kind: "interval",
									durationMinutes: 8,
									target: { metric: "hr", pct: 95, range: null },
									note: null,
								},
								{
									kind: "recovery",
									durationMinutes: 4,
									target: null,
									note: null,
								},
							],
						},
					],
					target: "intervalsIcu",
				},
			],
			today: "2026-03-14",
			primary: "intervalsIcu",
			targets: [
				{
					target: "intervalsIcu",
					connected: true,
					primary: true,
					detail: "i42",
				},
			],
		},
		{
			connected: false,
			timezone: null,
			workouts: [
				{
					id: "workout-2",
					date: "2026-03-16",
					startTime: "17:00",
					durationMinutes: 30,
					focus: "Yoga",
					description: null,
					edited: false,
					sport: "Yoga",
					steps: [],
					target: "google",
				},
			],
			today: null,
			primary: null,
			targets: [
				{ target: "google", connected: false, primary: false, detail: null },
			],
		},
	],
	UserInfo: [
		{ username: "alex", email: "alex@example.com", name: "Alex" },
		{ username: "alex", email: "", name: "" },
	],
	UserSettingsResponse: [
		{
			waxedChainReminder: {
				enabled: true,
				thresholdKm: 400.5,
				ntfyTopic: "rides",
				accumulatedKm: 120.4,
				remainingKm: 280.1,
				lastNotifiedAt: ISO,
			},
			coachModel: { coachModel: "z-ai/glm-5.2" },
			coachVerbosity: "standard",
			coachInstructions: "Speak plainly.",
			coachOnboarded: true,
			favoriteModels: ["z-ai/glm-5.2"],
			planRefresh: {
				enabled: true,
				refreshedWeek: "2026-W11",
				refreshedAt: ISO,
				lastStatus: "error",
				lastError: "timeout",
			},
			proactive: {
				enabled: true,
				kinds: { rideDebrief: true, readiness: false, missedWorkout: true },
				push: true,
				quietStart: "22:00",
				quietEnd: "07:00",
				maxPushesPerDay: 2,
				pushOpens: "app",
			},
			athleteProfile: {
				ftp: 256,
				maxHr: 188,
				goalEventDate: "2026-07-01",
				goalEventName: "Alpen Tour",
				goalDescription: "Finish strong",
				weeklyHours: 8.5,
				focusAreas: ["climbing"],
				location: "Freiburg",
			},
			stravaAutoDescription: "detailed",
		},
		{
			waxedChainReminder: {
				enabled: false,
				thresholdKm: 400,
				ntfyTopic: "",
				accumulatedKm: 0,
				remainingKm: 400,
				lastNotifiedAt: null,
			},
			coachModel: { coachModel: "z-ai/glm-5.2" },
			coachVerbosity: "concise",
			coachInstructions: "",
			coachOnboarded: false,
			favoriteModels: [],
			planRefresh: {
				enabled: false,
				refreshedWeek: null,
				refreshedAt: null,
				lastStatus: "never",
				lastError: null,
			},
			proactive: {
				enabled: false,
				kinds: { rideDebrief: true, readiness: true, missedWorkout: true },
				push: true,
				quietStart: "22:00",
				quietEnd: "07:00",
				maxPushesPerDay: 0,
				pushOpens: "web",
			},
			athleteProfile: {
				ftp: null,
				maxHr: null,
				goalEventDate: null,
				goalEventName: null,
				goalDescription: null,
				weeklyHours: null,
				focusAreas: [],
				location: null,
			},
			stravaAutoDescription: "off",
		},
	],
	AthleteEstimatesResponse: [
		{ inferredLocation: "Freiburg", estimatedFtp: 256, estimatedMaxHr: 188 },
		{ inferredLocation: null, estimatedFtp: null, estimatedMaxHr: null },
	],
	ZonesResponse: [
		{
			ftp: 256,
			maxHr: 188,
			source: "profile",
			powerZones: [
				{ name: "Z1 Recovery", lower: 0, upper: 141 },
				// JSON has no Infinity: the open top zone arrives as null.
				{ name: "Z7 Sprint", lower: 384, upper: Number.POSITIVE_INFINITY },
			],
			hrZones: [
				{ name: "Z6 Anaerobic", lower: 188, upper: Number.POSITIVE_INFINITY },
			],
			powerZonesOverridden: true,
			hrZonesOverridden: false,
		},
		{
			ftp: null,
			maxHr: null,
			source: "none",
			powerZones: [],
			hrZones: [],
			powerZonesOverridden: false,
			hrZonesOverridden: false,
		},
	],
	ProfileChangesResponse: [
		{
			entries: [
				{
					id: "change-1",
					createdAt: SQLITE,
					source: "update_profile",
					changes: {
						ftp: { old: null, new: 260 },
						focusAreas: { old: ["climbing"], new: [] },
					},
				},
			],
		},
		{ entries: [] },
	],
	CoachCheckin: checkins,
	CoachCheckinsResponse: [
		{
			checkins: [checkins[0]],
			unreadCount: 1,
			timezone: "Europe/Berlin",
			nextCursor: "cursor-1",
		},
		{
			checkins: [checkins[1]],
			unreadCount: 0,
			timezone: "UTC",
			nextCursor: null,
		},
	],
	ModelEntry: [
		{
			id: "z-ai/glm-5.2",
			name: "GLM 5.2",
			provider: "openrouter",
			vision: false,
		},
		{ id: "kimi-k2.6", name: "Kimi K2.6", provider: "ollama-cloud" },
	],
};

/** Every value of a union; a missing or extra one does not typecheck. */
function all<T extends string>(values: Record<T, true>): string[] {
	return Object.keys(values);
}

const stravaDescriptionStatus: Record<StravaDescriptionStatus, true> = {
	pending: true,
	published: true,
	skipped: true,
	error: true,
};

export const enumValues: Record<string, string[]> = {
	AnalysisStatus: all<AnalysisStatus>({
		idle: true,
		queued: true,
		running: true,
		done: true,
		error: true,
	}),
	StravaDescriptionMode: all<StravaDescriptionMode>({
		off: true,
		compact: true,
		detailed: true,
	}),
	StravaDescriptionStatus: all<StravaDescriptionStatus>(
		stravaDescriptionStatus,
	),
	StravaDescriptionStateStatus: all<StravaDescriptionState["status"]>({
		...stravaDescriptionStatus,
		idle: true,
	}),
	StravaDescriptionActionResult: all<StravaDescriptionActionResult>({
		published: true,
		removed: true,
		unchanged: true,
		not_linked: true,
		not_connected: true,
		scope_missing: true,
		not_found: true,
		athlete_edited: true,
		block_incomplete: true,
		too_long: true,
		error: true,
	}),
	HealthMetricStatus: all<HealthMetricStatus>({
		normal: true,
		lower: true,
		higher: true,
		elevated: true,
	}),
	TrainingNoteType: all<TrainingNoteType>({
		constraint: true,
		feedback: true,
		narrative: true,
	}),
	TrainingNoteAuthor: all<TrainingNoteAuthor>({ coach: true, athlete: true }),
	UIToolCallStatus: all<UIToolCallStatus>({
		executing: true,
		done: true,
		error: true,
	}),
	PlanTargetId: all<PlanTargetId>({ google: true, intervalsIcu: true }),
	IntervalsIcuBackfillStatus: all<IntervalsIcuBackfillStatus>({
		idle: true,
		running: true,
		done: true,
		error: true,
	}),
	PlanRefreshStatus: all<PlanRefreshStatus>({
		never: true,
		success: true,
		error: true,
	}),
	ProfileChangeSource: all<ProfileChangeSource>({
		manual: true,
		update_profile: true,
		set_zones: true,
		reset_zones: true,
	}),
	CheckinKind: all<CheckinKind>({
		ride_debrief: true,
		readiness: true,
		missed_workout: true,
	}),
	CheckinStatus: all<CheckinStatus>({
		unread: true,
		read: true,
		dismissed: true,
	}),
	CheckinPushStatus: all<CheckinPushStatus>({
		none: true,
		pending: true,
		sending: true,
		sent: true,
		skipped: true,
		error: true,
	}),
	CheckinPushTarget: all<CheckinPushTarget>({ web: true, app: true }),
	CoachVerbosity: all<CoachVerbosity>({
		concise: true,
		standard: true,
		detailed: true,
	}),
	TodayPlanStatus: all<TodayPlanStatus>({
		ready: true,
		not_connected: true,
		unavailable: true,
	}),
	PlannedSport: all<PlannedSport>({
		Ride: true,
		VirtualRide: true,
		WeightTraining: true,
		Run: true,
		Swim: true,
		Rowing: true,
		Yoga: true,
		Walk: true,
		Hike: true,
		Crossfit: true,
		Workout: true,
	}),
	WorkoutStepKind: all<WorkoutStepKind>({
		warmup: true,
		interval: true,
		recovery: true,
		cooldown: true,
		free: true,
	}),
	WorkoutTargetMetric: all<WorkoutTargetMetric>({
		power: true,
		hr: true,
		pace: true,
	}),
	Provider: all<Provider>({ openrouter: true, "ollama-cloud": true }),
	TrainerRole: all<TrainerMessage["role"]>({ user: true, assistant: true }),
	FinishReason: all<FinishReason>({
		stop: true,
		length: true,
		content_filter: true,
		tool_calls: true,
	}),
	ZonesSource: all<ZonesResponse["source"]>({
		profile: true,
		estimated: true,
		none: true,
	}),
};
