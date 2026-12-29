import type { ConnectIgpsportBody } from "@fit-analyzer/shared";
import { Hono } from "hono";
import { getUserId } from "../lib/getUserId.js";
import { getIgpsportStatus } from "../lib/igpsportConnection.js";
import {
	connectIgpsport,
	disconnectIgpsport,
	syncIgpsport,
} from "../lib/igpsportMirror.js";

/** iGPSPORT connection routes; the mirror itself is lib/igpsportMirror.ts. */
const igpsport = new Hono();

igpsport.get("/status", (c) => c.json(getIgpsportStatus(getUserId(c))));

/** POST /api/igpsport/connect — verify + store the iGPSPORT sign-in. */
igpsport.post("/connect", async (c) => {
	const userId = getUserId(c);
	const body = await c.req.json<ConnectIgpsportBody>().catch(() => null);
	const username =
		typeof body?.username === "string" ? body.username.trim() : "";
	const password = typeof body?.password === "string" ? body.password : "";
	if (!username || !password) {
		return c.json({ error: "Email and password are required" }, 400);
	}
	try {
		await connectIgpsport(userId, username, password);
	} catch (err) {
		return c.json({ error: (err as Error).message }, 400);
	}
	return c.json(getIgpsportStatus(userId));
});

/** DELETE /api/igpsport/disconnect — forget the sign-in; workouts stay. */
igpsport.delete("/disconnect", async (c) => {
	await disconnectIgpsport(getUserId(c));
	return c.json({ ok: true });
});

/** POST /api/igpsport/sync — "Sync now": a full pass over the coming week. */
igpsport.post("/sync", async (c) => {
	try {
		return c.json(await syncIgpsport(getUserId(c), { full: true }));
	} catch (err) {
		return c.json({ error: (err as Error).message }, 502);
	}
});

export { igpsport };
