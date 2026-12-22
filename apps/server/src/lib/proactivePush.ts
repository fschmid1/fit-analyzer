import {
	addDays,
	isKindEnabled,
	type CheckinSubject,
} from "@fit-analyzer/shared";
import { env } from "../env.js";
import type { CoachCheckinRepo } from "./coachCheckinRepo.js";
import { coachCheckinRepo } from "./coachCheckinRepo.js";
import { localDateInTimezone, localTimeInTimezone } from "./wallClock.js";
import {
	deriveCheckinPresentation,
	isQuietHours,
	plainTextExcerpt,
	READINESS_PUSH_BODY,
	remainingPushCap,
	pushSkipReason,
} from "./proactivePolicy.js";
import {
	proactiveSettingsRepo,
	type ProactiveSettingsRepo,
} from "./proactiveSettings.js";
import { getTrainingTimezone } from "./trainingTimezone.js";
import { getNtfyTopic } from "./notificationSettings.js";
import { sendNtfy, type NtfyMessage } from "./ntfy.js";
import { wallClockToInstant } from "./wallClock.js";

export interface ProactivePushDeps {
	checkinRepo: CoachCheckinRepo;
	settingsRepo: ProactiveSettingsRepo;
	getTimezone: (userId: string) => string | null;
	getTopic: (userId: string) => string;
	sendNtfy: (topic: string, message: NtfyMessage) => Promise<void>;
	now?: () => Date;
	baseUrl?: string | null;
}

function joinUrl(base: string, path: string): string {
	return `${base.replace(/\/+$/, "")}${path}`;
}

function localDayBounds(
	localDate: string,
	timezone: string,
): { startIso: string; endIso: string } {
	const nextDate = addDays(localDate, 1);
	const start =
		wallClockToInstant(`${localDate}T00:00:00`, timezone) ??
		new Date(`${localDate}T00:00:00Z`);
	const end =
		wallClockToInstant(`${nextDate}T00:00:00`, timezone) ??
		new Date(`${nextDate}T00:00:00Z`);
	return { startIso: start.toISOString(), endIso: end.toISOString() };
}

export type ProactivePush = ReturnType<typeof createProactivePush>;

export function createProactivePush(deps: ProactivePushDeps) {
	const locks = new Map<string, Promise<void>>();
	const rerunRequested = new Set<string>();
	const now = () => deps.now?.() ?? new Date();

	async function flushUser(userId: string): Promise<void> {
		const pending = deps.checkinRepo.listPendingPush(userId);
		if (pending.length === 0) return;

		const settings = deps.settingsRepo.get(userId);
		const topic = deps.getTopic(userId);
		const current = now();
		const timezone = deps.getTimezone(userId)?.trim() || "UTC";

		const skippedByReason = new Map<string, string[]>();
		const eligible: typeof pending = [];
		for (const checkin of pending) {
			const reason = pushSkipReason({
				checkin,
				settings,
				kindEnabled: isKindEnabled(settings, checkin.kind),
				topic,
				now: current,
			});
			if (reason) {
				const ids = skippedByReason.get(reason) ?? [];
				ids.push(checkin.id);
				skippedByReason.set(reason, ids);
			} else {
				eligible.push(checkin);
			}
		}
		for (const [reason, ids] of skippedByReason) {
			deps.checkinRepo.markPushSkipped(userId, ids, reason);
		}
		if (eligible.length === 0) return;

		// Quiet hours defer eligible check-ins; they stay pending for a later tick.
		const localTime = localTimeInTimezone(current, timezone);
		if (isQuietHours(localTime, settings.quietStart, settings.quietEnd)) {
			return;
		}

		const localDate = localDateInTimezone(current, timezone);
		const { startIso, endIso } = localDayBounds(localDate, timezone);
		const pushedToday = deps.checkinRepo.countPushedBetween(
			userId,
			startIso,
			endIso,
		);
		const remaining = remainingPushCap(settings.maxPushesPerDay, pushedToday);
		const selected = eligible.slice(0, remaining);
		const extras = eligible.slice(remaining);
		if (extras.length > 0) {
			deps.checkinRepo.markPushSkipped(
				userId,
				extras.map((c) => c.id),
				"daily_cap",
			);
		}
		if (selected.length === 0) return;

		const claimedIds = new Set(
			deps.checkinRepo.claimPendingPush(
				userId,
				selected.map((c) => c.id),
			),
		);
		const claimed = selected.filter((c) => claimedIds.has(c.id));
		if (claimed.length === 0) return;

		const baseUrl = (
			deps.baseUrl === undefined
				? (env.APP_BASE_URL ?? "")
				: (deps.baseUrl ?? "")
		).trim();
		const presentation = (
			kind: (typeof claimed)[number]["kind"],
			subject: CheckinSubject,
		) => deriveCheckinPresentation({ kind, subject });

		let message: NtfyMessage;
		if (claimed.length === 1) {
			const item = claimed[0];
			const pres = presentation(item.kind, item.subject);
			message = {
				title: item.title,
				body:
					item.kind === "readiness"
						? READINESS_PUSH_BODY
						: plainTextExcerpt(item.body),
				tags: pres.tags,
				...(baseUrl
					? {
							clickUrl: joinUrl(baseUrl, `/inbox?checkin=${item.id}`),
						}
					: {}),
			};
		} else {
			const tags = Array.from(
				new Set(
					claimed.flatMap((item) =>
						presentation(item.kind, item.subject).tags.split(","),
					),
				),
			).join(",");
			message = {
				title: `${claimed.length} coach updates`,
				body: claimed.map((item) => `- ${item.title}`).join("\n"),
				tags,
				...(baseUrl ? { clickUrl: joinUrl(baseUrl, "/inbox") } : {}),
			};
		}

		const ids = claimed.map((c) => c.id);
		try {
			await deps.sendNtfy(topic, message);
			deps.checkinRepo.markPushSent(userId, ids, current.toISOString());
		} catch (error) {
			const detail = error instanceof Error ? error.message : String(error);
			console.error(`[proactive] Push failed for ${userId}:`, error);
			deps.checkinRepo.markPushError(userId, ids, detail);
		}
	}

	/** Flush pending check-ins for one user, serialized by an in-process lock. */
	function flushPendingPushes(userId: string): Promise<void> {
		const existing = locks.get(userId);
		if (existing) {
			rerunRequested.add(userId);
			return existing;
		}
		const task = (async () => {
			try {
				do {
					rerunRequested.delete(userId);
					await flushUser(userId);
				} while (rerunRequested.has(userId));
			} finally {
				locks.delete(userId);
			}
		})();
		locks.set(userId, task);
		return task;
	}

	async function flushAllPendingPushes(): Promise<void> {
		const users = deps.checkinRepo.listUserIdsWithPendingPushes();
		for (const userId of users) {
			try {
				await flushPendingPushes(userId);
			} catch (error) {
				console.error(`[proactive] Flush failed for ${userId}:`, error);
			}
		}
	}

	/** Startup recovery: leftover sending rows become error (at-most-once). */
	function recoverSendingPushes(): number {
		return deps.checkinRepo.recoverSendingPushes();
	}

	return {
		flushPendingPushes,
		flushAllPendingPushes,
		recoverSendingPushes,
	};
}

export const proactivePush = createProactivePush({
	checkinRepo: coachCheckinRepo,
	settingsRepo: proactiveSettingsRepo,
	getTimezone: getTrainingTimezone,
	getTopic: getNtfyTopic,
	sendNtfy,
});

export function flushPendingPushes(userId: string): Promise<void> {
	return proactivePush.flushPendingPushes(userId);
}

export function flushAllPendingPushes(): Promise<void> {
	return proactivePush.flushAllPendingPushes();
}

export function recoverSendingPushes(): number {
	return proactivePush.recoverSendingPushes();
}
