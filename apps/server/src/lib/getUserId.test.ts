import { describe, expect, test } from "bun:test";
import { Hono } from "hono";
import { getUserId } from "./getUserId.js";

const app = new Hono().get("/", (c) => c.json({ user: getUserId(c) }));

describe("getUserId", () => {
	test("answers a request without the proxy header with a JSON 401", async () => {
		const res = await app.request("/");
		expect(res.status).toBe(401);
		expect(await res.json()).toEqual({
			error: "Missing x-authentik-username header",
		});
	});

	test("returns the proxy's user", async () => {
		const res = await app.request("/", {
			headers: { "x-authentik-username": "rider" },
		});
		expect(await res.json()).toEqual({ user: "rider" });
	});
});
