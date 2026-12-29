import type { CoachVerbosity } from "./coachVerbosity.js";
import type {
	ProactiveSettings,
	UpdateProactiveSettingsBody,
} from "./proactive.js";
import type {
	ActivityStats,
	AthleteProfile,
	CoachModelSettings,
	HealthAutoExportSettings,
	HealthData,
	HealthHistoryEntry,
	HealthSource,
	OpenwearablesSettings,
	PlanRefreshSettings,
	ProfileChangeEntry,
	StravaClubEvent,
	StravaDescriptionMode,
	UpdateAthleteProfileBody,
	WaxedChainReminderSettings,
} from "./types.js";

/**
 * Bodies of API routes that every client reads: the web app imports them, and
 * the iOS models are checked against them (apps/server/src/iosContract.test.ts).
 */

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

export interface StatsResponse {
	health: HealthData | null;
	activityStats: ActivityStats;
	sourceUsed: "openwearables" | "health_auto_export" | null;
	lastSyncAt: string | null;
	history: HealthHistoryEntry[];
	estimatedFtp: number | null;
	estimatedVo2max: number | null;
}

export interface StravaStatus {
	connected: boolean;
	athleteId?: number | null;
	scope?: string;
	/** True when the stored token may write activity descriptions. */
	canWrite?: boolean;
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

export interface StravaEventsPage {
	events: StravaClubEvent[];
	hasMore: boolean;
	total: number;
}

export interface WahooStatus {
	connected: boolean;
	wahooUserId?: number | null;
	scope?: string;
	webhookEnabled?: boolean | null;
}

export interface HaeStatus {
	configured: boolean;
	lastSyncAt?: string | null;
	healthSource?: HealthSource;
}

export interface ProfileChangesResponse {
	entries: ProfileChangeEntry[];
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

/** Outcome of one intervals.icu activity sync. */
export interface IntervalsIcuSyncResult {
	/** Rides imported into activities. */
	imported: number;
	/** Rides refreshed in place. */
	updated: number;
	/** Non-ride sessions imported as cross-training sessions. */
	sessionsImported: number;
	/** Non-ride sessions refreshed in place. */
	sessionsUpdated: number;
	skipped: number;
	failed: number;
	errors: string[];
}

/** Response body for GET /api/strava/routes/:id/gpx. */
export interface RouteGpxResponse {
	/** [lat, lng] or [lat, lng, elevation]. */
	coordinates: ([number, number] | [number, number, number])[];
	gpx: string | null;
}
