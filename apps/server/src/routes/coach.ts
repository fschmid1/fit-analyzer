import type {
	CheckinKind,
	CoachCheckin,
	CoachCheckinsResponse,
} from "@fit-analyzer/shared";
import { isCheckinKind } from "@fit-analyzer/shared";
import { Hono, type Context } from "hono";
import {
	coachCheckinRepo,
	type CoachCheckinRecord,
	type CoachCheckinRepo,
} from "../lib/coachCheckinRepo.js";
import { getUserId } from "../lib/getUserId.js";
import {
	deriveCheckinPresentation,
	localDateInTimezone,
} from "../lib/proactivePolicy.js";
import {
	resolveActivityIdsByRideKeys,
	resolveRideKeyForActivity,
} from "../lib/proactiveActivityQueries.js";
import { getTrainingTimezone } from "../lib/trainingTimezone.js";

export interface CoachRouteDeps {
	checkinRepo: CoachCheckinRepo;
	getTimezone: (userId: string) => string | null;
	resolveActivityIdsByRideKeys: (
		userId: string,
		rideKeys: readonly string[],
	) => Promise<Map<string, string>>;
	resolveRideKeyForActivity: (
		userId: string,
		activityId: string,
	) => Promise<string | null>;
}

function toCoachCheckin(
	record: CoachCheckinRecord,
	timezone: string,
	activityIds: Map<string, string>,
): CoachCheckin {
	const activityId =
		record.subject.type === "ride"
			? (activityIds.get(record.subject.rideKey) ?? null)
			: null;
	const presentation = deriveCheckinPresentation({
		kind: record.kind,
		subject: record.subject,
		activityId,
	});
	return {
		id: record.id,
		kind: record.kind,
		title: record.title,
		body: record.body,
		toolCalls: record.toolCalls,
		subject: record.subject,
		status: record.status,
		pushStatus: record.pushStatus,
		pushedAt: record.pushedAt,
		pushError: record.pushError,
		createdAt: record.createdAt,
		localDate: localDateInTimezone(new Date(record.createdAt), timezone),
		activityId,
		action: presentation.action,
	};
}

export function createCoachRoutes(deps: CoachRouteDeps) {
	const coach = new Hono();

	const requireUser = (c: {
		req: { header: (name: string) => string | undefined };
	}) => {
		try {
			return getUserId(c as never);
		} catch {
			return null;
		}
	};

	// Static routes must be registered before parameterized ones so
	// /checkins/unread-count is not swallowed by /checkins/:id.
	coach.get("/checkins/unread-count", (c) => {
		const userId = requireUser(c);
		if (!userId) return c.json({ error: "Unauthorized" }, 401);
		return c.json({ unreadCount: deps.checkinRepo.unreadCount(userId) });
	});

	coach.post("/checkins/read-all", (c) => {
		const userId = requireUser(c);
		if (!userId) return c.json({ error: "Unauthorized" }, 401);
		const updated = deps.checkinRepo.markAllRead(userId);
		return c.json({ ok: true, updated });
	});

	coach.get("/checkins", async (c) => {
		const userId = requireUser(c);
		if (!userId) return c.json({ error: "Unauthorized" }, 401);
		const timezone = deps.getTimezone(userId) || "UTC";

		const limitRaw = c.req.query("limit");
		let limit: number | undefined;
		if (limitRaw !== undefined) {
			const parsed = Number(limitRaw);
			if (!Number.isFinite(parsed) || parsed <= 0) {
				return c.json({ error: "limit must be a positive number" }, 400);
			}
			limit = Math.floor(parsed);
		}
		const kindRaw = c.req.query("kind");
		let kind: CheckinKind | null = null;
		if (kindRaw !== undefined && kindRaw !== "") {
			if (!isCheckinKind(kindRaw)) {
				return c.json({ error: "Invalid check-in kind" }, 400);
			}
			kind = kindRaw;
		}
		const dateRaw = c.req.query("date");
		if (dateRaw !== undefined && !/^\d{4}-\d{2}-\d{2}$/.test(dateRaw)) {
			return c.json({ error: "date must be YYYY-MM-DD" }, 400);
		}
		const before = c.req.query("before") || null;

		let rideKey = c.req.query("rideKey") || null;
		const activityId = c.req.query("activityId");
		if (!rideKey && activityId) {
			rideKey = await deps.resolveRideKeyForActivity(userId, activityId);
			if (!rideKey) {
				const response: CoachCheckinsResponse = {
					checkins: [],
					unreadCount: deps.checkinRepo.unreadCount(userId),
					timezone,
				};
				return c.json(response);
			}
		}

		const { items } = deps.checkinRepo.list(userId, {
			limit,
			before,
			kind,
			rideKey,
			date: dateRaw ?? null,
		});
		const activityIds = await deps.resolveActivityIdsByRideKeys(
			userId,
			items.flatMap((item) =>
				item.subject.type === "ride" ? [item.subject.rideKey] : [],
			),
		);
		const checkins = items.map((item) =>
			toCoachCheckin(item, timezone, activityIds),
		);
		const response: CoachCheckinsResponse = {
			checkins,
			unreadCount: deps.checkinRepo.unreadCount(userId),
			timezone,
		};
		return c.json(response);
	});

	coach.get("/checkins/:id", async (c) => {
		const userId = requireUser(c);
		if (!userId) return c.json({ error: "Unauthorized" }, 401);
		const record = deps.checkinRepo.getById(userId, c.req.param("id"));
		if (!record) return c.json({ error: "Check-in not found" }, 404);
		const timezone = deps.getTimezone(userId) || "UTC";
		const activityIds = await deps.resolveActivityIdsByRideKeys(
			userId,
			record.subject.type === "ride" ? [record.subject.rideKey] : [],
		);
		return c.json(toCoachCheckin(record, timezone, activityIds));
	});

	coach.post("/checkins/:id/read", async (c) => {
		const userId = requireUser(c);
		if (!userId) return c.json({ error: "Unauthorized" }, 401);
		const record = deps.checkinRepo.markRead(userId, c.req.param("id"));
		if (!record) return c.json({ error: "Check-in not found" }, 404);
		const timezone = deps.getTimezone(userId) || "UTC";
		const activityIds = await deps.resolveActivityIdsByRideKeys(
			userId,
			record.subject.type === "ride" ? [record.subject.rideKey] : [],
		);
		return c.json({
			checkin: toCoachCheckin(record, timezone, activityIds),
		});
	});

	coach.post("/checkins/:id/dismiss", async (c) => {
		const userId = requireUser(c);
		if (!userId) return c.json({ error: "Unauthorized" }, 401);
		const record = deps.checkinRepo.markDismissed(userId, c.req.param("id"));
		if (!record) return c.json({ error: "Check-in not found" }, 404);
		const timezone = deps.getTimezone(userId) || "UTC";
		const activityIds = await deps.resolveActivityIdsByRideKeys(
			userId,
			record.subject.type === "ride" ? [record.subject.rideKey] : [],
		);
		return c.json({
			checkin: toCoachCheckin(record, timezone, activityIds),
		});
	});

	return coach;
}

export const coach = createCoachRoutes({
	checkinRepo: coachCheckinRepo,
	getTimezone: getTrainingTimezone,
	resolveActivityIdsByRideKeys,
	resolveRideKeyForActivity,
});
