export type {
	ActivityRecord,
	ActivitySummary,
	LapMarker,
	ParsedActivity,
	Interval,
	SelectionStats,
	StoredRecord,
	ActivityListItem,
	StoredActivity,
	AnalysisStatus,
	CrossTrainingSession,
	CrossTrainingSessionsResponse,
	CreateActivityBody,
	IntervalConfig,
	UpdateIntervalsBody,
	WaxedChainReminderSettings,
	UpdateWaxedChainReminderSettingsBody,
	CoachModelSettings,
	UpdateCoachModelSettingsBody,
	UpdateFavoriteModelsBody,
	TrainerMessage,
	TrainerThread,
	TrainerAttachment,
	TrainerAttachmentKind,
	TrainerAttachmentRef,
	TrainerChatHistory,
	AppendTrainerMessagesBody,
	OpenwearablesSettings,
	UpdateOpenwearablesSettingsBody,
	HealthAutoExportSettings,
	HealthSource,
	TrainingNote,
	TrainingNoteType,
	TrainingNoteAuthor,
	TrainingNotesResponse,
	CreateTrainingNoteBody,
	UpdateTrainingNoteBody,
	PlanRefreshLogEntry,
	PlanRefreshLogResponse,
	HealthData,
	HealthContext,
	HealthMetric,
	HealthMetricStatus,
	ActivityStats,
	SleepStages,
	RecentNight,
	HeatmapPoint,
	HeatmapResponse,
	StravaClub,
	StravaClubEvent,
	StravaDescriptionMode,
	StravaDescriptionStatus,
	StravaDescriptionState,
	StravaActivityCandidate,
	StravaDescriptionPreview,
	StravaDescriptionActionResult,
	StravaDescriptionPublishResponse,
	HealthHistoryEntry,
	ToolParameter,
	ToolDefinition,
	ToolCall,
	ToolResult,
	UIToolCall,
	UIToolCallStatus,
	ToolStreamChunk,
	TrainerStreamChunk,
	ChartHighlight,
	GoogleCalendarStatus,
	PlannedWorkout,
	CalendarSyncRow,
	CalendarSyncResult,
	CalendarRemovalResult,
	UpdateCalendarTimezoneBody,
	PlanTargetId,
	PlanTargetStatus,
	PlanTargetSyncResult,
	PlanSyncResult,
	PlanTargetRemovalResult,
	PlanRemovalResult,
	IntervalsIcuBackfillStatus,
	IntervalsIcuBackfill,
	IntervalsIcuStatus,
	ConnectIntervalsIcuBody,
	StartIntervalsIcuBackfillBody,
	IgpsportStatus,
	ConnectIgpsportBody,
	IgpsportSyncResult,
	TrainingTimezoneResponse,
	PlanRefreshStatus,
	PlanRefreshSettings,
	PlanWorkout,
	TrainingPlanResponse,
	AthleteProfile,
	UpdateAthleteProfileBody,
	UpdateZoneOverridesBody,
	ProfileChangeEntry,
	ProfileChangeSource,
} from "./types.js";

export type {
	HealthSyncBody,
	HealthSyncDay,
	HealthSyncSleep,
	HealthSyncStatus,
	HealthSyncWorkout,
} from "./healthSync.js";

export type {
	TodayLoad,
	TodayPlan,
	TodayPlanStatus,
	TodayReadiness,
	TodayResponse,
	TodaySleep,
	TodayWorkout,
} from "./today.js";

export type {
	CheckinKind,
	CheckinStatus,
	CheckinPushStatus,
	CheckinSubject,
	CheckinAction,
	CoachCheckin,
	ProactiveKinds,
	ProactiveSettings,
	UpdateProactiveSettingsBody,
	CoachCheckinsResponse,
} from "./proactive.js";

export {
	DEFAULT_PROACTIVE_KINDS,
	DEFAULT_PROACTIVE_SETTINGS,
	isCheckinKind,
	isQuietTime,
	isKindEnabled,
} from "./proactive.js";

export {
	APPROX_CHARS_PER_TOKEN,
	APPROX_TOKENS_PER_IMAGE,
	estimateContextTokens,
	GENERAL_ACTIVITY_ID,
	GENERAL_THREAD_NAME,
	PROFILE_CHANGE_SOURCE_LABELS,
	SILENT_TOOL_NAMES,
	isSilentToolName,
} from "./types.js";

export type {
	WorkoutTargetMetric,
	WorkoutTarget,
	WorkoutStepKind,
	WorkoutStep,
	WorkoutRepeat,
	WorkoutStepItem,
	PlannedSport,
} from "./workoutPlan.js";

export {
	DEFAULT_PLANNED_SPORT,
	SUPPORTED_PLANNED_SPORTS,
	STRUCTURED_PLANNED_SPORTS,
	DEFAULT_START_TIME,
	formatWorkoutTarget,
	formatWorkoutTargetWatts,
	isPlannedSport,
	isWorkoutRepeat,
	normalizePlannedSport,
	normalizeWorkoutSteps,
	planTargetLabel,
	plannedSportEmoji,
	renderWorkoutSteps,
	supportsWorkoutSteps,
	totalWorkoutMinutes,
} from "./workoutPlan.js";

export {
	AVAILABLE_MODELS,
	getCoachModelDisplayName,
	getModelProvider,
	isKnownTextOnlyModel,
} from "./coachModels.js";
export type { AvailableModelId, ModelEntry, Provider } from "./coachModels.js";

export {
	COACH_VERBOSITIES,
	COACH_VERBOSITY_BLURBS,
	COACH_VERBOSITY_LABELS,
	DEFAULT_COACH_VERBOSITY,
	isCoachVerbosity,
} from "./coachVerbosity.js";
export type { CoachVerbosity } from "./coachVerbosity.js";

export {
	DEFAULT_COACH_INSTRUCTIONS,
	MAX_COACH_INSTRUCTIONS_LENGTH,
	isCoachInstructionsWithinLimit,
	normalizeCoachInstructions,
} from "./coachInstructions.js";

export {
	buildPowerBySecond,
	buildCadenceBySecond,
	buildMetricBySecond,
	buildMetricBySecondFromTimeSeries,
	mapStoredRecords,
	computeNormalizedPower,
	normalizedPowerFromSeconds,
	computeNormalizedCadence,
	normalizedCadenceFromSeconds,
	peakPowerFromSeconds,
	peakPowerFromTimeSeries,
} from "./power.js";

export {
	detectPowerIntervals,
	detectHeartRateIntervals,
} from "./intervals.js";

export type {
	ZoneBand,
	ZoneRange,
	ZoneOverride,
	ZonesResponse,
} from "./zones.js";
export {
	POWER_ZONE_BANDS,
	HR_ZONE_BANDS,
	resolveZones,
	applyZoneOverrides,
	isZoneOverride,
	isZoneOverrideArray,
	normalizeZoneOverride,
	normalizeZoneOverrides,
	formatZoneRange,
} from "./zones.js";

export { parseFit } from "./parseFit.js";

export {
	addDays,
	mondayIndex,
	mondayOf,
	isoWeekKey,
	planWeekFor,
} from "./planWeek.js";
export type { PlanWeek } from "./planWeek.js";
export type {
	UserInfo,
	UserSettingsResponse,
	AthleteEstimatesResponse,
	StatsResponse,
	StravaStatus,
	SyncResult,
	StravaEventsPage,
	WahooStatus,
	HaeStatus,
	ProfileChangesResponse,
	UserSettingsPatch,
	IntervalsIcuSyncResult,
	RouteGpxResponse,
} from "./responses.js";
