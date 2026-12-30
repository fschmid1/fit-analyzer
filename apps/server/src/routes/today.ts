import { Hono } from "hono";
import { coachCheckinRepo } from "../lib/coachCheckinRepo.js";
import { getUserId } from "../lib/getUserId.js";
import { getHealthData } from "../lib/healthData.js";
import { healthHistoryRepo } from "../lib/healthHistory.js";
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
			health: getHealthData,
			newestHealthDate: (userId, date) =>
				healthHistoryRepo.newestReadinessDate(userId, date),
			trainingLoad: computeTrainingLoad,
			unreadCheckins: (userId) => coachCheckinRepo.unreadCount(userId),
		}),
	),
);

export { today };
