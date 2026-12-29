import { Hono } from "hono";
import { activities } from "./routes/activities.js";
import { coach } from "./routes/coach.js";
import { attachments } from "./routes/attachments.js";
import { health } from "./routes/health.js";
import { healthAutoExport } from "./routes/healthAutoExport.js";
import { heatmap } from "./routes/heatmap.js";
import { me } from "./routes/me.js";
import { strava } from "./routes/strava.js";
import { trainer } from "./routes/trainer.js";
import { trainingState } from "./routes/trainingState.js";
import { wahoo } from "./routes/wahoo.js";
import { google } from "./routes/google.js";
import { igpsport } from "./routes/igpsport.js";
import { intervalsIcu } from "./routes/intervalsIcu.js";
import { plan } from "./routes/plan.js";
import { sessions } from "./routes/sessions.js";
import { today } from "./routes/today.js";

/**
 * Every API route, mounted under /api on both listeners. The iOS contract test
 * reads its route table, so mount new routers here.
 */
const api = new Hono();

api.route("/activities", activities);
api.route("/coach", coach);
api.route("/trainer/attachments", attachments);
api.route("/health", health);
api.route("/health-auto-export", healthAutoExport);
api.route("/heatmap", heatmap);
api.route("/me", me);
api.route("/strava", strava);
api.route("/google", google);
api.route("/igpsport", igpsport);
api.route("/intervals-icu", intervalsIcu);
api.route("/plan", plan);
api.route("/sessions", sessions);
api.route("/today", today);
api.route("/trainer", trainer);
api.route("/training-state", trainingState);
api.route("/wahoo", wahoo);

export { api };
