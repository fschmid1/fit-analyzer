import "./testAppDb.js";
import { afterAll, describe, expect, it } from "bun:test";

process.env.OPENROUTER_KEY = "test-key";
const { db } = await import("../db.js");
const { requestActivityAnalysis } = await import("./activityAnalysis.js");
const { activityAnalysisRepo } = await import("./activityAnalysisRepo.js");
const { createTrainerStreamConsumer } = await import(
	"./trainerStreamRegistry.js"
);

const USER = "user-a";
const originalFetch = globalThis.fetch;
afterAll(() => {
	globalThis.fetch = originalFetch;
});

/** Regenerate a ride that already has a good report, against `body`. */
async function regenerate(activityId: string, body: string) {
	db.run(
		`INSERT INTO activities (id, date, summary, records, laps, user_id, analysis, analysis_status)
		 VALUES (?, '2020-01-01', ?, '[]', '[]', ?, 'The good report', 'done')`,
		[
			activityId,
			JSON.stringify({ date: "2020-01-01", totalTimerTime: 60 }),
			USER,
		],
	);
	globalThis.fetch = (async () =>
		new Response(body)) as unknown as typeof fetch;

	const streamId = requestActivityAnalysis(USER, activityId, {
		regenerate: true,
	});
	const reader = createTrainerStreamConsumer(streamId).getReader();
	let stream = "";
	for (let r = await reader.read(); !r.done; r = await reader.read()) {
		stream += r.value;
	}
	const row = db
		.query<{ analysis: string }, [string]>(
			"SELECT analysis FROM activities WHERE id = ?",
		)
		.get(activityId);
	return {
		stream,
		analysis: row?.analysis,
		state: activityAnalysisRepo.getState(activityId, USER),
	};
}

const event = (content: string, finish_reason: string | null = null) =>
	`data: ${JSON.stringify({ choices: [{ delta: { content }, finish_reason }] })}\n\n`;

describe("regenerating an analysis", () => {
	it("keeps the previous report when the provider fails mid-stream", async () => {
		const { stream, analysis, state } = await regenerate(
			"ride-error",
			`${event("## Overview")}data: ${JSON.stringify({ error: { message: "Upstream overloaded" } })}\n\n`,
		);
		expect(analysis).toBe("The good report");
		expect(state).toEqual({ status: "error", error: "Upstream overloaded" });
		expect(stream).toContain("RUN_ERROR");
		expect(stream).toContain("Upstream overloaded");
	});

	it("keeps the previous report when the new one hits the length limit", async () => {
		const { stream, analysis, state } = await regenerate(
			"ride-length",
			event("## Overview", "length"),
		);
		expect(analysis).toBe("The good report");
		expect(state?.status).toBe("error");
		expect(state?.error).toContain("length limit");
		expect(stream).toContain("RUN_ERROR");
	});
});
