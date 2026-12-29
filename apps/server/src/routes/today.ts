import { Hono } from "hono";
import { coachCheckinRepo } from "../lib/coachCheckinRepo.js";
import { getUserId } from "../lib/getUserId.js";
import { resolveHealth } from "../lib/healthSource.js";
import { readToday } from "../lib/today.js";
import { computeTrainingLoad } from "../lib/trainingLoad.js";
import { readTrainingPlan } from "../lib/trainingPlan.js";
import { getTrainingTimezone } from "../lib/trainingTimezone.js";
import { todayInTrainingTimezone } from "../lib/trainingToday.js";

const today = new Hono();

/** GET /api/today: the plan, the load, the health and the inbox of the day. */
today.get("/", async (c) =>
	c.json(
		await readToday(getUserId(c), {
			timezone: getTrainingTimezone,
			date: todayInTrainingTimezone,
			readPlan: readTrainingPlan,
			resolveHealth,
			trainingLoad: computeTrainingLoad,
			unreadCheckins: (userId) => coachCheckinRepo.unreadCount(userId),
		}),
	),
);

export { today };
