import { Hono } from "hono";
import { getUserId } from "../lib/getUserId.js";
import { crossTrainingSessionRepo } from "../lib/crossTrainingSessionRepo.js";

/**
 * Cross-training sessions: completed non-ride activities (strength, run, swim,
 * …) from intervals.icu and Apple Health as summaries. Read-only: they belong
 * to those sources, and the coach never writes here.
 */

const sessions = new Hono();

/** GET /api/sessions — the athlete's sessions, newest first. */
sessions.get("/", (c) => {
	const userId = getUserId(c);
	return c.json({ sessions: crossTrainingSessionRepo.list(userId) });
});

export { sessions };
