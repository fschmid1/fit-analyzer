import { Hono } from "hono";
import type {
	UpdateProactiveSettingsBody,
	UpdateWaxedChainReminderSettingsBody,
	UpdateAthleteProfileBody,
	UpdateZoneOverridesBody,
	ZoneOverride,
	ProfileChangeEntry,
	ProfileChangesResponse,
	AthleteEstimatesResponse,
	UserSettingsResponse,
} from "@fit-analyzer/shared";
import {
	MAX_COACH_INSTRUCTIONS_LENGTH,
	isCoachInstructionsWithinLimit,
	isZoneOverrideArray,
	normalizeCoachInstructions,
	normalizeZoneOverrides,
} from "@fit-analyzer/shared";
import {
	getCoachInstructionsSettings,
	getCoachModelSettings,
	getCoachOnboardedSettings,
	getCoachVerbositySettings,
	updateCoachInstructionsSettings,
	updateCoachModelSettings,
	updateCoachVerbositySettings,
} from "../lib/coachSettings.js";
import {
	getFavoriteModels,
	updateFavoriteModels,
} from "../lib/favoriteModels.js";
import { getOwUserId } from "../lib/owClient.js";
import {
	getWaxedChainReminderSettings,
	resetWaxedChainReminderProgress,
	sendTestWaxedChainReminder,
	updateWaxedChainReminderSettings,
} from "../lib/waxedChainReminders.js";
import { hasHaeToken, getHaeLastSync } from "../lib/haeClient.js";
import { hasPlanTarget } from "../lib/planGuidance.js";
import {
	getPlanRefreshSettings,
	updatePlanRefreshEnabled,
} from "../lib/planRefreshSettings.js";
import {
	getProactiveSettings,
	updateProactiveSettings,
	validateProactiveSettingsPatch,
} from "../lib/proactiveSettings.js";
import { getNtfyTopic, updateNtfyTopic } from "../lib/notificationSettings.js";
import {
	getStravaAutoDescription,
	isStravaDescriptionMode,
	updateStravaAutoDescription,
} from "../lib/stravaDescriptionSettings.js";
import { stravaDescriptionRepo } from "../lib/stravaDescriptionRepo.js";
import { sendNtfy } from "../lib/ntfy.js";
import { checkinClick } from "../lib/proactivePush.js";
import {
	changeAthleteProfile,
	getAthleteProfile,
} from "../lib/athleteProfile.js";
import { inferLocationFromActivities } from "../lib/athleteStats.js";
import { profileChangesRepo } from "../lib/profileChanges.js";
import {
	changeZoneOverrides,
	getUserEstimates,
	getUserZones,
	resetZoneOverrides,
} from "../lib/zonesService.js";
import { db } from "../db.js";
import { getIdentity, getUserId } from "../lib/getUserId.js";
import {
	getTrainingTimezone,
	setTrainingTimezone,
} from "../lib/trainingTimezone.js";
import { isValidTimezone } from "../lib/wallClock.js";

const me = new Hono();

// GET /me/athlete-estimates — heavy derived athlete data used by the settings page.
// Kept separate from /me/settings so the settings page can load fast and only
// request these estimates when the athlete profile card needs them.
me.get("/athlete-estimates", (c) => {
	const userId = getUserId(c);

	const profile = getAthleteProfile(userId);
	const estimates = getUserEstimates(userId);
	return c.json({
		inferredLocation: profile.location
			? null
			: inferLocationFromActivities(userId),
		...estimates,
	} satisfies AthleteEstimatesResponse);
});

// GET /me/zones — resolved power and heart-rate zones for the current athlete.
// Applies per-user overrides on top of derived defaults when present.
me.get("/zones", (c) => {
	const userId = getUserId(c);

	return c.json(getUserZones(userId), 200, { "Cache-Control": "no-store" });
});

// PUT /me/zones — replace the full override array for power and/or HR zones.
// Omitting a side leaves it unchanged. Passing null clears that side back to
// derived defaults.
me.put("/zones", async (c) => {
	const userId = getUserId(c);

	const body = await c.req.json<UpdateZoneOverridesBody>();

	if (
		body.powerZones !== undefined &&
		body.powerZones !== null &&
		!isZoneOverrideArray(body.powerZones)
	) {
		return c.json({ error: "powerZones must be an array of zone ranges" }, 400);
	}
	if (
		body.hrZones !== undefined &&
		body.hrZones !== null &&
		!isZoneOverrideArray(body.hrZones)
	) {
		return c.json({ error: "hrZones must be an array of zone ranges" }, 400);
	}

	const normalize = (zones: ZoneOverride[] | null | undefined) =>
		zones ? normalizeZoneOverrides(zones) : zones;
	const zones = changeZoneOverrides(userId, "manual", {
		power: normalize(body.powerZones),
		hr: normalize(body.hrZones),
	});
	return c.json(zones, 200, { "Cache-Control": "no-store" });
});

// POST /me/zones/reset — clear all zone overrides, return to pure derivation.
me.post("/zones/reset", (c) => {
	const userId = getUserId(c);

	return c.json(resetZoneOverrides(userId, "manual"), 200, {
		"Cache-Control": "no-store",
	});
});

// GET /me/profile-changes — recent changelog entries (profile + zones).
me.get("/profile-changes", (c) => {
	const userId = getUserId(c);

	const entries: ProfileChangeEntry[] = profileChangesRepo.list(userId, 50);
	return c.json({ entries } satisfies ProfileChangesResponse);
});

// GET /me — return the current user info
me.get("/", (c) => {
	const identity = getIdentity(c);
	return identity
		? c.json(identity)
		: c.json({ error: "Not authenticated" }, 401);
});

// GET /me/training-timezone — the athlete's timezone, shared by every plan
// target (ADR-0005).
me.get("/training-timezone", (c) => {
	const userId = getUserId(c);
	return c.json({ timezone: getTrainingTimezone(userId) });
});

// PATCH /me/training-timezone — set the athlete's timezone.
me.patch("/training-timezone", async (c) => {
	const userId = getUserId(c);
	const body = await c.req
		.json<{ timezone?: string }>()
		.catch(() => ({ timezone: undefined }));
	if (!body.timezone || !isValidTimezone(body.timezone)) {
		return c.json({ error: "Invalid timezone" }, 400);
	}
	setTrainingTimezone(userId, body.timezone);
	return c.json({ timezone: body.timezone });
});

const healthSourceStmt = db.prepare<
	{ health_source: "openwearables" | "health_auto_export" | "auto" },
	[string]
>("SELECT health_source FROM user_settings WHERE user_id = ?");

async function readSettings(userId: string): Promise<UserSettingsResponse> {
	const haeConfigured = hasHaeToken(userId);
	return {
		waxedChainReminder: getWaxedChainReminderSettings(userId),
		coachModel: await getCoachModelSettings(userId),
		coachVerbosity: getCoachVerbositySettings(userId),
		coachInstructions: getCoachInstructionsSettings(userId),
		coachOnboarded: getCoachOnboardedSettings(userId),
		favoriteModels: getFavoriteModels(userId),
		openwearables: { owUserId: getOwUserId(userId) },
		planRefresh: getPlanRefreshSettings(userId),
		proactive: getProactiveSettings(userId),
		healthAutoExport: {
			apiKey: haeConfigured ? "••••••••" : null,
			configured: haeConfigured,
			healthSource:
				healthSourceStmt.get(userId)?.health_source ?? "openwearables",
			lastSyncAt: getHaeLastSync(userId),
		},
		athleteProfile: getAthleteProfile(userId),
		stravaAutoDescription: getStravaAutoDescription(userId),
	};
}

// GET /me/settings — return persisted user settings
me.get("/settings", async (c) => {
	return c.json(await readSettings(getUserId(c)));
});

// PATCH /me/settings — update persisted user settings
me.patch("/settings", async (c) => {
	const userId = getUserId(c);

	const body = await c.req.json<
		Partial<UpdateWaxedChainReminderSettingsBody> &
			Partial<UpdateAthleteProfileBody> & {
				coachModel?: string;
				coachVerbosity?: string;
				coachInstructions?: string;
				favoriteModels?: string[];
				owUserId?: string;
				healthSource?: string;
				ntfyTopic?: string;
				planRefreshEnabled?: boolean;
				stravaAutoDescription?: string;
				proactive?: unknown;
			}
	>();

	// Validate the free-form instructions before any field is written, so a
	// rejected request leaves the rest of the settings untouched.
	if (
		body.coachInstructions !== undefined &&
		typeof body.coachInstructions !== "string"
	) {
		return c.json({ error: "coachInstructions must be a string" }, 400);
	}
	const instructions =
		body.coachInstructions !== undefined
			? normalizeCoachInstructions(body.coachInstructions)
			: undefined;
	if (
		instructions !== undefined &&
		!isCoachInstructionsWithinLimit(instructions)
	) {
		return c.json(
			{
				error: `coachInstructions must be ${MAX_COACH_INSTRUCTIONS_LENGTH} characters or fewer`,
			},
			400,
		);
	}

	let proactivePatch: UpdateProactiveSettingsBody | undefined;
	if (body.proactive !== undefined) {
		const validation = validateProactiveSettingsPatch(body.proactive);
		if (!validation.ok) {
			return c.json({ error: validation.error }, 400);
		}
		proactivePatch = validation.patch;
	}

	if (typeof body.coachModel === "string" && body.coachModel.trim()) {
		await updateCoachModelSettings(userId, {
			coachModel: body.coachModel.trim(),
		});
	}

	if (body.coachVerbosity !== undefined) {
		updateCoachVerbositySettings(userId, body.coachVerbosity);
	}

	if (instructions !== undefined) {
		updateCoachInstructionsSettings(userId, instructions);
	}

	if (Array.isArray(body.favoriteModels)) {
		updateFavoriteModels(userId, body.favoriteModels);
	}

	const hasProfileUpdate =
		body.ftp !== undefined ||
		body.maxHr !== undefined ||
		body.goalEventDate !== undefined ||
		body.goalEventName !== undefined ||
		body.goalDescription !== undefined ||
		body.weeklyHours !== undefined ||
		body.focusAreas !== undefined ||
		body.location !== undefined;
	if (hasProfileUpdate) {
		const isPositiveNumberOrNull = (v: unknown): v is number | null =>
			v === null || (typeof v === "number" && Number.isFinite(v) && v > 0);
		const isNullableString = (v: unknown): v is string | null =>
			v === null || typeof v === "string";
		const isStringArray = (v: unknown): v is string[] =>
			Array.isArray(v) && v.every((x) => typeof x === "string");

		if (
			(body.ftp !== undefined && !isPositiveNumberOrNull(body.ftp)) ||
			(body.maxHr !== undefined && !isPositiveNumberOrNull(body.maxHr)) ||
			(body.weeklyHours !== undefined &&
				!isPositiveNumberOrNull(body.weeklyHours)) ||
			(body.goalEventDate !== undefined &&
				!isNullableString(body.goalEventDate)) ||
			(body.goalEventName !== undefined &&
				!isNullableString(body.goalEventName)) ||
			(body.goalDescription !== undefined &&
				!isNullableString(body.goalDescription)) ||
			(body.focusAreas !== undefined && !isStringArray(body.focusAreas)) ||
			(body.location !== undefined && !isNullableString(body.location))
		) {
			return c.json({ error: "Invalid athleteProfile payload" }, 400);
		}

		changeAthleteProfile(userId, "manual", {
			ftp: body.ftp,
			maxHr: body.maxHr,
			goalEventDate: body.goalEventDate,
			goalEventName: body.goalEventName,
			goalDescription: body.goalDescription,
			weeklyHours: body.weeklyHours,
			focusAreas: body.focusAreas,
			location: body.location,
		});
	}

	if (typeof body.owUserId === "string") {
		const trimmed = body.owUserId.trim();
		db.prepare(
			"INSERT INTO user_settings (user_id, ow_user_id) VALUES (?, ?) ON CONFLICT(user_id) DO UPDATE SET ow_user_id = excluded.ow_user_id",
		).run(userId, trimmed || null);
	}

	if (
		body.healthSource === "openwearables" ||
		body.healthSource === "health_auto_export" ||
		body.healthSource === "auto"
	) {
		db.prepare(
			"INSERT INTO user_settings (user_id, health_source) VALUES (?, ?) ON CONFLICT(user_id) DO UPDATE SET health_source = excluded.health_source",
		).run(userId, body.healthSource);
	}

	if (typeof body.ntfyTopic === "string") {
		updateNtfyTopic(userId, body.ntfyTopic);
	}

	if (typeof body.planRefreshEnabled === "boolean") {
		if (body.planRefreshEnabled) {
			if (!hasPlanTarget(userId)) {
				return c.json(
					{
						error:
							"Connect intervals.icu or Google Calendar before enabling weekly plan refresh",
					},
					400,
				);
			}
			if (!getTrainingTimezone(userId)) {
				return c.json(
					{
						error:
							"Set your training timezone before enabling weekly plan refresh",
					},
					400,
				);
			}
		}
		updatePlanRefreshEnabled(userId, body.planRefreshEnabled);
	}

	if (body.enabled !== undefined || body.thresholdKm !== undefined) {
		const current = getWaxedChainReminderSettings(userId);
		const thresholdKm =
			body.thresholdKm !== undefined
				? Number(body.thresholdKm)
				: current.thresholdKm;
		const enabled = body.enabled !== undefined ? body.enabled : current.enabled;

		if (typeof enabled !== "boolean") {
			return c.json({ error: "enabled must be a boolean" }, 400);
		}

		if (!Number.isFinite(thresholdKm) || thresholdKm <= 0) {
			return c.json({ error: "thresholdKm must be a positive number" }, 400);
		}

		if (enabled && !getNtfyTopic(userId)) {
			return c.json(
				{ error: "ntfyTopic is required when reminders are enabled" },
				400,
			);
		}

		updateWaxedChainReminderSettings(userId, {
			enabled,
			thresholdKm,
			ntfyTopic: getNtfyTopic(userId),
		});
	}

	if (body.stravaAutoDescription !== undefined) {
		if (!isStravaDescriptionMode(body.stravaAutoDescription)) {
			return c.json(
				{ error: "stravaAutoDescription must be off, compact or detailed" },
				400,
			);
		}
		updateStravaAutoDescription(userId, body.stravaAutoDescription);
		// Turning it off cancels publishes already waiting in the debounce.
		if (body.stravaAutoDescription === "off") {
			stravaDescriptionRepo.clearPendingForUser(userId);
		}
	}

	if (proactivePatch !== undefined) {
		updateProactiveSettings(userId, proactivePatch);
	}

	return c.json(await readSettings(userId));
});

// POST /me/settings/waxed-chain/reset — reset persisted reminder progress
me.post("/settings/waxed-chain/reset", (c) => {
	const userId = getUserId(c);

	const settings = resetWaxedChainReminderProgress(userId);
	return c.json({ waxedChainReminder: settings });
});

// POST /me/settings/waxed-chain/send-test — send a test notification
me.post("/settings/waxed-chain/send-test", async (c) => {
	const userId = getUserId(c);

	try {
		await sendTestWaxedChainReminder(userId);
		return c.json({ ok: true });
	} catch (error) {
		return c.json(
			{
				error:
					error instanceof Error
						? error.message
						: "Failed to send test notification",
			},
			400,
		);
	}
});

// POST /me/settings/proactive/send-test — send a test ntfy message directly.
// Bypasses quiet hours and the daily cap and creates no check-in.
me.post("/settings/proactive/send-test", async (c) => {
	let userId: string;
	try {
		userId = getUserId(c);
	} catch {
		return c.json({ error: "Not authenticated" }, 401);
	}
	const topic = getNtfyTopic(userId);
	if (!topic.trim()) {
		return c.json(
			{ error: "Configure an ntfy topic before sending a test notification" },
			400,
		);
	}
	try {
		await sendNtfy(topic, {
			title: "Proactive coach test",
			body: "Proactive coach notifications are working.",
			tags: "bicycle,bar_chart",
			// Tapping it shows whether check-ins will open where they should.
			...checkinClick(getProactiveSettings(userId).pushOpens),
		});
		return c.json({ ok: true });
	} catch (error) {
		return c.json(
			{
				error:
					error instanceof Error
						? error.message
						: "Failed to send test notification",
			},
			400,
		);
	}
});

export { me };
