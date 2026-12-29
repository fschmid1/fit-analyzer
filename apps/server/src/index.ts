import { Hono } from "hono";
import { serveStatic } from "hono/bun";
import { logger } from "hono/logger";
import { env } from "./env.js";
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
import { initTools } from "./lib/tools/init.js";
import {
	runPlanRefreshTick,
	startPlanRefreshScheduler,
} from "./lib/planRefreshScheduler.js";
import { startTokenListener } from "./lib/tokenListener.js";
import { startIgpsportMirror } from "./lib/igpsportMirror.js";
import { startIntervalsIcuPoller } from "./lib/intervalsIcuImporter.js";
import { startActivityAnalysisWorker } from "./lib/activityAnalysis.js";
import { startStravaDescriptionWorker } from "./lib/stravaDescriptionWiring.js";
import {
	expireCoachThreads,
	startThreadExpiryScheduler,
} from "./lib/threadExpiry.js";
import { coachTriggerRepo } from "./lib/coachTriggerRepo.js";
import { coachTriggerQueue } from "./lib/coachTriggerQueue.js";
import { recoverSendingPushes } from "./lib/proactivePush.js";
import {
	runProactiveTick,
	startProactiveScheduler,
} from "./lib/proactiveScheduler.js";

initTools();

// Coach chat threads are throwaway: sweep threads inactive for over 24h.
expireCoachThreads();
startThreadExpiryScheduler();

// Activity analysis: rides are queued for the coach as they are imported.
// A run interrupted by a restart is put back in line, then the queue starts.
startActivityAnalysisWorker();

// Strava descriptions (ADR-0010): publish the managed block for rides imported
// while the process was down, then let imports enqueue new ones.
startStravaDescriptionWorker();

// Weekly Plan refresh (ADR-0003): register the hourly tick and run one catch-up
// pass on startup so a missed week is refreshed after downtime.
startPlanRefreshScheduler();
void runPlanRefreshTick().catch((err) => {
	console.error("[plan-refresh] Startup catch-up failed:", err);
});

// IntervalsIcu activity import (ADR-0005): a five-minute poll, independent of
// the hourly plan refresh. Rides reach the app the same way Strava's do.
startIntervalsIcuPoller();

// iGPSPORT device mirror (ADR-0012): upcoming intervals.icu rides are kept in
// the bike computer's workout library.
startIgpsportMirror();

// Proactive coach: put interrupted triggers back in line, recover any push
// left mid-send before the first flush, then register the 15-minute tick and
// run one catch-up pass.
const requeuedTriggers = coachTriggerRepo.requeueInterrupted();
if (requeuedTriggers > 0) {
	console.log(
		`[proactive] Requeued ${requeuedTriggers} interrupted trigger(s)`,
	);
}
const recoveredPushes = recoverSendingPushes();
if (recoveredPushes > 0) {
	console.log(`[proactive] Recovered ${recoveredPushes} interrupted push(es)`);
}
void coachTriggerQueue.pump();
startProactiveScheduler();
void runProactiveTick().catch((err) => {
	console.error("[proactive] Startup catch-up failed:", err);
});

const app = new Hono();

// Request logging
app.use("*", logger());

// API routes
app.route("/api/activities", activities);
app.route("/api/coach", coach);
app.route("/api/trainer/attachments", attachments);
app.route("/api/health", health);
app.route("/api/health-auto-export", healthAutoExport);
app.route("/api/heatmap", heatmap);
app.route("/api/me", me);
app.route("/api/strava", strava);
app.route("/api/google", google);
app.route("/api/igpsport", igpsport);
app.route("/api/intervals-icu", intervalsIcu);
app.route("/api/plan", plan);
app.route("/api/sessions", sessions);
app.route("/api/trainer", trainer);
app.route("/api/training-state", trainingState);
app.route("/api/wahoo", wahoo);

// Serve the built frontend static files (in production, ./public contains the web build)
app.use("/*", serveStatic({ root: "./public" }));
// SPA fallback — serve index.html for any unmatched route
app.get("*", serveStatic({ root: "./public", path: "index.html" }));

const port = env.PORT;

const hostname = "0.0.0.0";

// Allow long-running requests (e.g. LLM compaction) — 255 is the Bun maximum
const idleTimeout = 255;

console.log(`Server starting on http://${hostname}:${port}`);

// Bearer-token API for clients that bypass the Authentik proxy, on its own port.
startTokenListener(app, env, { hostname, idleTimeout });

export default {
	port,
	hostname,
	fetch: app.fetch,
	idleTimeout,
};
