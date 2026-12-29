import {
	addDays,
	DEFAULT_PROACTIVE_KINDS,
	DEFAULT_PROACTIVE_SETTINGS,
	isCheckinPushTarget,
	isQuietTime,
	type ProactiveKinds,
	type ProactiveSettings,
	type UpdateProactiveSettingsBody,
} from "@fit-analyzer/shared";
import type { Database } from "bun:sqlite";
import { db } from "../db.js";
import { localDateInTimezone } from "./wallClock.js";
import { resolveTrainingTimezone } from "./trainingTimezone.js";
import {
	isGoogleConnectionActive,
	isIntervalsIcuConnectionActive,
} from "./planTargets.js";

interface SettingsRow {
	proactive_enabled: number | null;
	proactive_kinds: string | null;
	proactive_push: number | null;
	proactive_quiet_start: string | null;
	proactive_quiet_end: string | null;
	proactive_max_pushes_per_day: number | null;
	proactive_push_opens: string | null;
	proactive_missed_check_date: string | null;
	training_timezone: string | null;
}

const SETTINGS_COLUMNS = `
  proactive_enabled, proactive_kinds, proactive_push, proactive_quiet_start,
  proactive_quiet_end, proactive_max_pushes_per_day, proactive_push_opens,
  proactive_missed_check_date, training_timezone
`;

const KIND_KEYS = ["rideDebrief", "readiness", "missedWorkout"] as const;

const boolOr = (value: unknown, fallback: boolean): boolean =>
	typeof value === "boolean" ? value : fallback;

const isMaxPushes = (value: unknown): value is number =>
	typeof value === "number" &&
	Number.isInteger(value) &&
	value >= 0 &&
	value <= 5;

function parseKinds(raw: string | null): ProactiveKinds {
	let parsed: Record<string, unknown> = {};
	try {
		const value = raw ? JSON.parse(raw) : null;
		if (value && typeof value === "object") parsed = value;
	} catch {
		/* fall back to defaults */
	}
	const kinds = { ...DEFAULT_PROACTIVE_KINDS };
	for (const key of KIND_KEYS) {
		kinds[key] = boolOr(parsed[key], kinds[key]);
	}
	return kinds;
}

function rowToSettings(row: SettingsRow | null): ProactiveSettings {
	if (!row)
		return {
			...DEFAULT_PROACTIVE_SETTINGS,
			kinds: { ...DEFAULT_PROACTIVE_KINDS },
		};
	return {
		enabled: Boolean(row.proactive_enabled ?? 0),
		kinds: parseKinds(row.proactive_kinds),
		push: Boolean(row.proactive_push ?? 1),
		quietStart: isQuietTime(row.proactive_quiet_start)
			? row.proactive_quiet_start
			: DEFAULT_PROACTIVE_SETTINGS.quietStart,
		quietEnd: isQuietTime(row.proactive_quiet_end)
			? row.proactive_quiet_end
			: DEFAULT_PROACTIVE_SETTINGS.quietEnd,
		maxPushesPerDay: isMaxPushes(row.proactive_max_pushes_per_day)
			? row.proactive_max_pushes_per_day
			: DEFAULT_PROACTIVE_SETTINGS.maxPushesPerDay,
		pushOpens: isCheckinPushTarget(row.proactive_push_opens)
			? row.proactive_push_opens
			: DEFAULT_PROACTIVE_SETTINGS.pushOpens,
	};
}

export type ProactiveSettingsValidation =
	| { ok: true; patch: UpdateProactiveSettingsBody }
	| { ok: false; error: string };

/**
 * Validate the whole proactive settings patch before any field is written.
 * Returns a normalized partial patch, or one readable error.
 */
export function validateProactiveSettingsPatch(
	input: unknown,
): ProactiveSettingsValidation {
	if (!isRecord(input)) {
		return { ok: false, error: "proactive must be an object" };
	}
	const raw = input;
	const patch: UpdateProactiveSettingsBody = {};

	for (const key of ["enabled", "push"] as const) {
		if (raw[key] === undefined) continue;
		if (typeof raw[key] !== "boolean") {
			return { ok: false, error: `proactive.${key} must be a boolean` };
		}
		patch[key] = raw[key];
	}

	if (raw.kinds !== undefined) {
		if (!isRecord(raw.kinds)) {
			return { ok: false, error: "proactive.kinds must be an object" };
		}
		const kindsRaw = raw.kinds;
		const kinds: Partial<ProactiveKinds> = {};
		for (const key of KIND_KEYS) {
			if (kindsRaw[key] === undefined) continue;
			if (typeof kindsRaw[key] !== "boolean") {
				return {
					ok: false,
					error: `proactive.kinds.${key} must be a boolean`,
				};
			}
			kinds[key] = kindsRaw[key];
		}
		for (const key of Object.keys(kindsRaw)) {
			if (!(KIND_KEYS as readonly string[]).includes(key)) {
				return { ok: false, error: `Unknown proactive kind: ${key}` };
			}
		}
		patch.kinds = kinds;
	}

	for (const key of ["quietStart", "quietEnd"] as const) {
		if (raw[key] === undefined) continue;
		if (!isQuietTime(raw[key])) {
			return {
				ok: false,
				error: `proactive.${key} must be HH:MM (00:00–23:59)`,
			};
		}
		patch[key] = raw[key];
	}

	if (raw.maxPushesPerDay !== undefined) {
		if (!isMaxPushes(raw.maxPushesPerDay)) {
			return {
				ok: false,
				error: "proactive.maxPushesPerDay must be an integer 0–5",
			};
		}
		patch.maxPushesPerDay = raw.maxPushesPerDay;
	}

	if (raw.pushOpens !== undefined) {
		if (!isCheckinPushTarget(raw.pushOpens)) {
			return { ok: false, error: "proactive.pushOpens must be web or app" };
		}
		patch.pushOpens = raw.pushOpens;
	}
	return { ok: true, patch };
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return value != null && typeof value === "object" && !Array.isArray(value);
}

export interface ProactiveCandidate {
	userId: string;
	/** Training timezone, or null when unset. */
	timezone: string | null;
	/** Timezone used for schedule gates, falling back to UTC. */
	scheduleTimezone: string;
	hasPlanTarget: boolean;
	kinds: ProactiveKinds;
}

export type MissedCandidate = ProactiveCandidate & {
	timezone: string;
	hasPlanTarget: true;
};

export interface ProactiveCandidateSnapshot {
	all: ProactiveCandidate[];
	missed: MissedCandidate[];
}

export type ProactiveSettingsRepo = ReturnType<
	typeof createProactiveSettingsRepo
>;

export function createProactiveSettingsRepo(database: Database) {
	const getStmt = database.prepare<SettingsRow, [string]>(
		`SELECT ${SETTINGS_COLUMNS} FROM user_settings WHERE user_id = ?`,
	);
	const upsertStmt = database.prepare(
		`INSERT INTO user_settings
		   (user_id, proactive_enabled, proactive_kinds, proactive_push,
		    proactive_quiet_start, proactive_quiet_end,
		    proactive_max_pushes_per_day, proactive_push_opens,
		    proactive_missed_check_date)
		 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
		 ON CONFLICT(user_id) DO UPDATE SET
		   proactive_enabled = excluded.proactive_enabled,
		   proactive_kinds = excluded.proactive_kinds,
		   proactive_push = excluded.proactive_push,
		   proactive_quiet_start = excluded.proactive_quiet_start,
		   proactive_quiet_end = excluded.proactive_quiet_end,
		   proactive_max_pushes_per_day = excluded.proactive_max_pushes_per_day,
		   proactive_push_opens = excluded.proactive_push_opens,
		   proactive_missed_check_date = excluded.proactive_missed_check_date`,
	);
	const setWatermarkStmt = database.prepare(
		`INSERT INTO user_settings (user_id, proactive_missed_check_date)
		 VALUES (?, ?)
		 ON CONFLICT(user_id) DO UPDATE SET
		   proactive_missed_check_date = excluded.proactive_missed_check_date`,
	);
	const candidatesStmt = database.prepare<
		{
			user_id: string;
			timezone: string | null;
			schedule_timezone: string;
			calendar_id: string | null;
			api_key: string | null;
			key_valid: number | null;
			proactive_kinds: string | null;
		},
		[]
	>(
		`SELECT s.user_id AS user_id,
		        COALESCE(s.training_timezone, g.tz) AS timezone,
		        COALESCE(s.training_timezone, g.tz, 'UTC') AS schedule_timezone,
		        g.calendar_id AS calendar_id,
		        i.api_key AS api_key,
		        i.key_valid AS key_valid,
		        s.proactive_kinds AS proactive_kinds
		   FROM user_settings s
		   LEFT JOIN google_tokens g ON g.user_id = s.user_id
		   LEFT JOIN intervals_icu_connections i ON i.user_id = s.user_id
		  WHERE s.proactive_enabled = 1`,
	);

	const listAll = (): ProactiveCandidate[] =>
		candidatesStmt.all().map((row) => ({
			userId: row.user_id,
			timezone: row.timezone,
			scheduleTimezone: row.schedule_timezone,
			hasPlanTarget:
				isGoogleConnectionActive({ calendarId: row.calendar_id }) ||
				isIntervalsIcuConnectionActive({
					api_key: row.api_key,
					key_valid: row.key_valid,
				}),
			kinds: parseKinds(row.proactive_kinds),
		}));

	return {
		get(userId: string): ProactiveSettings {
			return rowToSettings(getStmt.get(userId) ?? null);
		},

		/**
		 * Merge a validated patch and write the proactive columns. Enabling
		 * proactive (or missed workouts) sets the missed-check watermark to
		 * yesterday so yesterday is not checked retroactively.
		 */
		update(
			userId: string,
			patch: UpdateProactiveSettingsBody,
			now = new Date(),
		): ProactiveSettings {
			const row = getStmt.get(userId) ?? null;
			const current = rowToSettings(row);
			const next: ProactiveSettings = {
				enabled: patch.enabled ?? current.enabled,
				kinds: { ...current.kinds, ...(patch.kinds ?? {}) },
				push: patch.push ?? current.push,
				quietStart: patch.quietStart ?? current.quietStart,
				quietEnd: patch.quietEnd ?? current.quietEnd,
				maxPushesPerDay: patch.maxPushesPerDay ?? current.maxPushesPerDay,
				pushOpens: patch.pushOpens ?? current.pushOpens,
			};
			const enablingProactive = next.enabled && !current.enabled;
			const enablingMissed =
				next.enabled &&
				next.kinds.missedWorkout &&
				!current.kinds.missedWorkout;
			let watermark = row?.proactive_missed_check_date ?? null;
			if (enablingProactive || enablingMissed) {
				const tz = resolveTrainingTimezone(database, userId)?.trim() || "UTC";
				const today = localDateInTimezone(now, tz);
				watermark = addDays(today, -1);
			}
			upsertStmt.run(
				userId,
				next.enabled ? 1 : 0,
				JSON.stringify(next.kinds),
				next.push ? 1 : 0,
				next.quietStart,
				next.quietEnd,
				next.maxPushesPerDay,
				next.pushOpens,
				watermark,
			);
			return next;
		},

		getMissedCheckDate(userId: string): string | null {
			return getStmt.get(userId)?.proactive_missed_check_date ?? null;
		},

		setMissedCheckDate(userId: string, date: string): void {
			setWatermarkStmt.run(userId, date);
		},

		/** One candidate query snapshot for a scheduler tick. */
		listCandidateSnapshot(): ProactiveCandidateSnapshot {
			const all = listAll();
			return {
				all,
				missed: all.filter(
					(candidate): candidate is MissedCandidate =>
						candidate.hasPlanTarget && candidate.timezone !== null,
				),
			};
		},
	};
}

export const proactiveSettingsRepo = createProactiveSettingsRepo(db);

export function getProactiveSettings(userId: string): ProactiveSettings {
	return proactiveSettingsRepo.get(userId);
}

export function updateProactiveSettings(
	userId: string,
	patch: UpdateProactiveSettingsBody,
	now = new Date(),
): ProactiveSettings {
	return proactiveSettingsRepo.update(userId, patch, now);
}
