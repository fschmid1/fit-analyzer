import type {
	StoredRecord,
	WaxedChainReminderSettings,
} from "@fit-analyzer/shared";
import { db } from "../db.js";
import { getNtfyTopic, updateNtfyTopic } from "./notificationSettings.js";
import { sendNtfy } from "./ntfy.js";

const DEFAULT_THRESHOLD_KM = 300;

interface UserSettingsRow {
	waxed_chain_reminders_enabled: number;
	waxed_chain_reminder_km: number;
	waxed_chain_accumulated_km: number;
	waxed_chain_last_notified_at: string | null;
	waxed_chain_started_at: string | null;
}

const getSettingsStmt = db.prepare<UserSettingsRow, [string]>(
	`SELECT
      waxed_chain_reminders_enabled,
      waxed_chain_reminder_km,
      waxed_chain_accumulated_km,
      waxed_chain_last_notified_at,
      waxed_chain_started_at
   FROM user_settings
   WHERE user_id = ?`,
);

// Switching reminders on starts the wax; saving them again leaves it alone.
const upsertSettingsStmt = db.prepare(
	`INSERT INTO user_settings (
      user_id,
      waxed_chain_reminders_enabled,
      waxed_chain_reminder_km,
      waxed_chain_started_at
   ) VALUES (?, ?, ?, ?)
   ON CONFLICT(user_id) DO UPDATE SET
      waxed_chain_reminders_enabled = excluded.waxed_chain_reminders_enabled,
      waxed_chain_reminder_km = excluded.waxed_chain_reminder_km,
      waxed_chain_started_at = CASE
         WHEN excluded.waxed_chain_reminders_enabled = 1
          AND user_settings.waxed_chain_reminders_enabled = 0
         THEN excluded.waxed_chain_started_at
         ELSE user_settings.waxed_chain_started_at
      END`,
);

const resetStmt = db.prepare(
	`INSERT INTO user_settings (user_id, waxed_chain_started_at) VALUES (?, ?)
   ON CONFLICT(user_id) DO UPDATE SET
      waxed_chain_accumulated_km = 0,
      waxed_chain_last_notified_at = NULL,
      waxed_chain_started_at = excluded.waxed_chain_started_at`,
);

const addDistanceStmt = db.prepare<{ km: number }, [number, string]>(
	`UPDATE user_settings
      SET waxed_chain_accumulated_km = waxed_chain_accumulated_km + ?
    WHERE user_id = ?
RETURNING waxed_chain_accumulated_km AS km`,
);

const markNotifiedStmt = db.prepare(
	`UPDATE user_settings
      SET waxed_chain_accumulated_km = ?, waxed_chain_last_notified_at = ?
    WHERE user_id = ?`,
);

function sanitizeThresholdKm(value: number): number {
	return Number.isFinite(value) && value > 0
		? Math.round(value)
		: DEFAULT_THRESHOLD_KM;
}

function roundKm(value: number): number {
	return Math.round(value * 10) / 10;
}

function toPublicSettings(
	userId: string,
	row: UserSettingsRow | null,
): WaxedChainReminderSettings {
	const thresholdKm = sanitizeThresholdKm(
		row?.waxed_chain_reminder_km ?? DEFAULT_THRESHOLD_KM,
	);
	const accumulatedKm = Math.max(0, row?.waxed_chain_accumulated_km ?? 0);
	const remainingKm =
		accumulatedKm >= thresholdKm ? 0 : thresholdKm - accumulatedKm;

	return {
		enabled: Boolean(row?.waxed_chain_reminders_enabled ?? 0),
		thresholdKm,
		ntfyTopic: getNtfyTopic(userId),
		accumulatedKm: roundKm(accumulatedKm),
		remainingKm: roundKm(remainingKm),
		lastNotifiedAt: row?.waxed_chain_last_notified_at ?? null,
	};
}

export function computeDistanceKm(records: StoredRecord[]): number {
	if (records.length < 2) return 0;

	let distanceKm = 0;

	for (let i = 1; i < records.length; i++) {
		const prev = records[i - 1];
		const current = records[i];
		const dt = current.elapsedSeconds - prev.elapsedSeconds;

		if (!Number.isFinite(dt) || dt <= 0) continue;

		const prevSpeed = prev.speed;
		const currentSpeed = current.speed;

		if (prevSpeed === null && currentSpeed === null) continue;

		const sampleSpeedKmh =
			prevSpeed !== null && currentSpeed !== null
				? (prevSpeed + currentSpeed) / 2
				: (currentSpeed ?? prevSpeed ?? 0);

		distanceKm += sampleSpeedKmh * (dt / 3600);
	}

	return distanceKm;
}

async function sendWaxedChainReminder(
	topic: string,
	thresholdKm: number,
	accumulatedKm: number,
) {
	await sendNtfy(topic, {
		title: "Waxed chain reminder",
		tags: "bicycle,maintenance",
		body: `You rode ${roundKm(accumulatedKm)} km since the last chain wax. Configured reminder: ${thresholdKm} km.`,
	});
}

export async function sendTestWaxedChainReminder(
	userId: string,
): Promise<void> {
	const settings = getWaxedChainReminderSettings(userId);

	if (!settings.ntfyTopic) {
		throw new Error("ntfyTopic is not configured");
	}

	await sendWaxedChainReminder(
		settings.ntfyTopic,
		settings.thresholdKm,
		settings.accumulatedKm,
	);
}

export function getWaxedChainReminderSettings(
	userId: string,
): WaxedChainReminderSettings {
	return toPublicSettings(userId, getSettingsStmt.get(userId) ?? null);
}

export function updateWaxedChainReminderSettings(
	userId: string,
	input: { enabled: boolean; thresholdKm: number; ntfyTopic: string },
): WaxedChainReminderSettings {
	upsertSettingsStmt.run(
		userId,
		input.enabled ? 1 : 0,
		sanitizeThresholdKm(input.thresholdKm),
		input.enabled ? new Date().toISOString() : null,
	);
	updateNtfyTopic(userId, input.ntfyTopic);

	return getWaxedChainReminderSettings(userId);
}

export function resetWaxedChainReminderProgress(
	userId: string,
): WaxedChainReminderSettings {
	resetStmt.run(userId, new Date().toISOString());
	return getWaxedChainReminderSettings(userId);
}

/**
 * True when the ride finished after the current wax started, however late it is
 * imported. Every importer hands over real UTC instants, so they compare
 * directly. A ride without a usable timestamp cannot be placed: not counted.
 */
function isOnCurrentWax(
	records: StoredRecord[],
	startedAt: string | null,
): boolean {
	if (!startedAt) return true;
	const finishedAt = Date.parse(records.at(-1)?.timestamp ?? "");
	return finishedAt >= Date.parse(startedAt);
}

export async function handleNewActivityForWaxedChainReminder(
	userId: string,
	records: StoredRecord[],
): Promise<void> {
	const row = getSettingsStmt.get(userId) ?? null;
	const settings = toPublicSettings(userId, row);

	if (!settings.enabled || !settings.ntfyTopic) {
		return;
	}

	if (!isOnCurrentWax(records, row?.waxed_chain_started_at ?? null)) {
		return;
	}

	const activityDistanceKm = computeDistanceKm(records);
	if (activityDistanceKm <= 0) {
		return;
	}

	const total = addDistanceStmt.get(activityDistanceKm, userId);
	if (!total || total.km < settings.thresholdKm) return;

	try {
		await sendWaxedChainReminder(
			settings.ntfyTopic,
			settings.thresholdKm,
			total.km,
		);
	} catch (error) {
		// The distance stays above the threshold, so the next ride tries again.
		console.error(
			`[waxed-chain] Failed to send reminder for user ${userId}:`,
			error,
		);
		return;
	}

	// While sending, another ride may have added distance, which must stay, or
	// a new wax may have started, which this reminder says nothing about.
	const current = getSettingsStmt.get(userId);
	if (current?.waxed_chain_started_at !== row?.waxed_chain_started_at) return;
	markNotifiedStmt.run(
		(current?.waxed_chain_accumulated_km ?? 0) % settings.thresholdKm,
		new Date().toISOString(),
		userId,
	);
}
