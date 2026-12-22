import type {
	ProactiveKinds,
	ProactiveSettings,
	UpdateProactiveSettingsBody,
} from "@fit-analyzer/shared";
import {
	DEFAULT_PROACTIVE_KINDS,
	DEFAULT_PROACTIVE_SETTINGS,
	isQuietTime,
} from "@fit-analyzer/shared";
import type { Database } from "bun:sqlite";
import { addDays } from "@fit-analyzer/shared";
import { db } from "../db.js";
import { wallClockMinute } from "./wallClock.js";

interface SettingsRow {
	proactive_enabled: number | null;
	proactive_kinds: string | null;
	proactive_push: number | null;
	proactive_quiet_start: string | null;
	proactive_quiet_end: string | null;
	proactive_max_pushes_per_day: number | null;
	proactive_missed_check_date: string | null;
	training_timezone: string | null;
}

const SETTINGS_COLUMNS = `
  proactive_enabled, proactive_kinds, proactive_push, proactive_quiet_start,
  proactive_quiet_end, proactive_max_pushes_per_day, proactive_missed_check_date,
  training_timezone
`;

function parseKinds(raw: string | null): ProactiveKinds {
	if (!raw) return { ...DEFAULT_PROACTIVE_KINDS };
	try {
		const parsed = JSON.parse(raw) as Partial<ProactiveKinds>;
		return {
			rideDebrief:
				typeof parsed.rideDebrief === "boolean"
					? parsed.rideDebrief
					: DEFAULT_PROACTIVE_KINDS.rideDebrief,
			readiness:
				typeof parsed.readiness === "boolean"
					? parsed.readiness
					: DEFAULT_PROACTIVE_KINDS.readiness,
			missedWorkout:
				typeof parsed.missedWorkout === "boolean"
					? parsed.missedWorkout
					: DEFAULT_PROACTIVE_KINDS.missedWorkout,
		};
	} catch {
		return { ...DEFAULT_PROACTIVE_KINDS };
	}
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
		maxPushesPerDay:
			typeof row.proactive_max_pushes_per_day === "number" &&
			row.proactive_max_pushes_per_day >= 0 &&
			row.proactive_max_pushes_per_day <= 5
				? row.proactive_max_pushes_per_day
				: DEFAULT_PROACTIVE_SETTINGS.maxPushesPerDay,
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
	if (input == null || typeof input !== "object" || Array.isArray(input)) {
		return { ok: false, error: "proactive must be an object" };
	}
	const raw = input as Record<string, unknown>;
	const patch: UpdateProactiveSettingsBody = {};
	if (raw.enabled !== undefined) {
		if (typeof raw.enabled !== "boolean") {
			return { ok: false, error: "proactive.enabled must be a boolean" };
		}
		patch.enabled = raw.enabled;
	}
	if (raw.push !== undefined) {
		if (typeof raw.push !== "boolean") {
			return { ok: false, error: "proactive.push must be a boolean" };
		}
		patch.push = raw.push;
	}
	if (raw.kinds !== undefined) {
		if (
			raw.kinds == null ||
			typeof raw.kinds !== "object" ||
			Array.isArray(raw.kinds)
		) {
			return { ok: false, error: "proactive.kinds must be an object" };
		}
		const kindsRaw = raw.kinds as Record<string, unknown>;
		const kinds: Partial<ProactiveKinds> = {};
		for (const key of ["rideDebrief", "readiness", "missedWorkout"] as const) {
			if (kindsRaw[key] === undefined) continue;
			if (typeof kindsRaw[key] !== "boolean") {
				return {
					ok: false,
					error: `proactive.kinds.${key} must be a boolean`,
				};
			}
			kinds[key] = kindsRaw[key] as boolean;
		}
		for (const key of Object.keys(kindsRaw)) {
			if (
				key !== "rideDebrief" &&
				key !== "readiness" &&
				key !== "missedWorkout"
			) {
				return {
					ok: false,
					error: `Unknown proactive kind: ${key}`,
				};
			}
		}
		patch.kinds = kinds;
	}
	if (raw.quietStart !== undefined) {
		if (!isQuietTime(raw.quietStart)) {
			return {
				ok: false,
				error: "proactive.quietStart must be HH:MM (00:00–23:59)",
			};
		}
		patch.quietStart = raw.quietStart;
	}
	if (raw.quietEnd !== undefined) {
		if (!isQuietTime(raw.quietEnd)) {
			return {
				ok: false,
				error: "proactive.quietEnd must be HH:MM (00:00–23:59)",
			};
		}
		patch.quietEnd = raw.quietEnd;
	}
	if (raw.maxPushesPerDay !== undefined) {
		const value = raw.maxPushesPerDay;
		if (
			typeof value !== "number" ||
			!Number.isInteger(value) ||
			value < 0 ||
			value > 5
		) {
			return {
				ok: false,
				error: "proactive.maxPushesPerDay must be an integer 0–5",
			};
		}
		patch.maxPushesPerDay = value;
	}
	return { ok: true, patch };
}

export interface ProactiveCandidate {
	userId: string;
	/** Training timezone, or null when unset. */
	timezone: string | null;
	/** Timezone used for schedule gates, falling back to UTC. */
	scheduleTimezone: string;
	hasPlanTarget: boolean;
	kinds: ProactiveKinds;
	healthSource: "openwearables" | "health_auto_export" | "auto";
}

export type ProactiveSettingsRepo = ReturnType<
	typeof createProactiveSettingsRepo
>;

export function createProactiveSettingsRepo(database: Database) {
	const getStmt = database.prepare<SettingsRow, [string]>(
		`SELECT ${SETTINGS_COLUMNS} FROM user_settings WHERE user_id = ?`,
	);
	const getTimezoneStmt = database.prepare<
		{ tz: string | null },
		[string, string]
	>(
		`SELECT COALESCE(
		   (SELECT training_timezone FROM user_settings WHERE user_id = ?),
		   (SELECT tz FROM google_tokens WHERE user_id = ?)
		 ) AS tz`,
	);
	const getWatermarkStmt = database.prepare<
		{ proactive_missed_check_date: string | null },
		[string]
	>("SELECT proactive_missed_check_date FROM user_settings WHERE user_id = ?");
	const upsertStmt = database.prepare(
		`INSERT INTO user_settings
		   (user_id, proactive_enabled, proactive_kinds, proactive_push,
		    proactive_quiet_start, proactive_quiet_end,
		    proactive_max_pushes_per_day, proactive_missed_check_date)
		 VALUES (?, ?, ?, ?, ?, ?, ?, ?)
		 ON CONFLICT(user_id) DO UPDATE SET
		   proactive_enabled = excluded.proactive_enabled,
		   proactive_kinds = excluded.proactive_kinds,
		   proactive_push = excluded.proactive_push,
		   proactive_quiet_start = excluded.proactive_quiet_start,
		   proactive_quiet_end = excluded.proactive_quiet_end,
		   proactive_max_pushes_per_day = excluded.proactive_max_pushes_per_day,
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
			has_plan_target: number;
			proactive_kinds: string | null;
			health_source: string | null;
		},
		[]
	>(
		`SELECT s.user_id AS user_id,
		        COALESCE(s.training_timezone, g.tz) AS timezone,
		        COALESCE(s.training_timezone, g.tz, 'UTC') AS schedule_timezone,
		        CASE
		          WHEN g.calendar_id IS NOT NULL
		            OR (i.api_key IS NOT NULL AND i.key_valid IS NOT 0)
		          THEN 1 ELSE 0
		        END AS has_plan_target,
		        s.proactive_kinds AS proactive_kinds,
		        COALESCE(s.health_source, 'openwearables') AS health_source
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
			hasPlanTarget: row.has_plan_target === 1,
			kinds: parseKinds(row.proactive_kinds),
			healthSource:
				row.health_source === "health_auto_export" ||
				row.health_source === "auto"
					? row.health_source
					: "openwearables",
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
			};
			const enablingProactive = next.enabled && !current.enabled;
			const enablingMissed =
				next.enabled &&
				next.kinds.missedWorkout &&
				!current.kinds.missedWorkout;
			let watermark = row?.proactive_missed_check_date ?? null;
			if (enablingProactive || enablingMissed) {
				const tz = getTimezoneStmt.get(userId, userId)?.tz?.trim() || "UTC";
				const today = wallClockMinute(now, tz).slice(0, 10);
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
				watermark,
			);
			return next;
		},

		getMissedCheckDate(userId: string): string | null {
			return getWatermarkStmt.get(userId)?.proactive_missed_check_date ?? null;
		},

		setMissedCheckDate(userId: string, date: string): void {
			setWatermarkStmt.run(userId, date);
		},

		/** One candidate query snapshot for a scheduler tick. */
		listCandidateSnapshot(): {
			all: ProactiveCandidate[];
			missed: ProactiveCandidate[];
		} {
			const all = listAll();
			return {
				all,
				missed: all.filter(
					(candidate) => candidate.hasPlanTarget && candidate.timezone !== null,
				),
			};
		},

		listCandidates(): ProactiveCandidate[] {
			return listAll();
		},

		/** Missed-workout candidate query: excludes users without target + tz. */
		listMissedCandidates(): ProactiveCandidate[] {
			return this.listCandidateSnapshot().missed;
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
