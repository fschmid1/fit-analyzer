import { describe, expect, it } from "bun:test";
import { readOAuthResult } from "./oauthResult";

describe("readOAuthResult", () => {
	it("maps the redirect parameter to its integration", () => {
		expect(readOAuthResult("?google=connected")).toMatchObject({
			id: "calendar",
			type: "success",
		});
		expect(readOAuthResult("?tab=x&wahoo=error")).toMatchObject({
			id: "wahoo",
			type: "error",
		});
	});

	it("ignores other parameters and values", () => {
		expect(readOAuthResult("?strava=maybe&foo=connected")).toBeNull();
	});
});
