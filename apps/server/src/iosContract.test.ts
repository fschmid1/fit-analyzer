import "./lib/testAppDb.js";
import {
	afterAll,
	beforeAll,
	describe,
	expect,
	it,
	setSystemTime,
	spyOn,
} from "bun:test";
import type { TrainerAttachment, TrainerMessage } from "@fit-analyzer/shared";
import { enumValues, typeExamples } from "./iosContractExamples.js";
import { encodeTestFit } from "./lib/testFit.js";

/**
 * Exports the API's contract as fixtures that the iOS app's Swift tests decode
 * (apps/ios/Packages/FitAPI). A change here that the committed fixtures do not
 * have fails this test; updating them makes the Swift tests check the change.
 */

process.env.OPENROUTER_KEY = "test-key";

const { api } = await import("./api.js");
const { attachmentRepo } = await import("./lib/attachmentRepo.js");
const { coachCheckinRepo } = await import("./lib/coachCheckinRepo.js");
const { crossTrainingSessionRepo } = await import(
	"./lib/crossTrainingSessionRepo.js"
);
const { messageRepo } = await import("./lib/messageRepo.js");
const { planRefreshLogRepo } = await import("./lib/planRefreshLogRepo.js");
const { threadRepo } = await import("./lib/threadRepo.js");
const { initTools } = await import("./lib/tools/init.js");
const { trainingNotesRepo } = await import("./lib/trainingNotesRepo.js");
const { db } = await import("./db.js");

const FIXTURES = `${import.meta.dir}/../../ios/Packages/FitAPI/Tests/FitAPITests/Fixtures`;
const UPDATE = process.env.UPDATE_IOS_FIXTURES === "1";
const UPDATE_COMMAND =
	"UPDATE_IOS_FIXTURES=1 bun test --isolate apps/server/src/iosContract.test.ts";

const USER = "alex";
const NOW = "2026-03-14T10:00:00.000Z";
const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g;

async function expectFixture(name: string, content: unknown): Promise<void> {
	const text =
		typeof content === "string"
			? content
			: `${JSON.stringify(content, null, "\t")}\n`;
	const file = Bun.file(`${FIXTURES}/${name}`);
	if (UPDATE) {
		await Bun.write(file, text);
		return;
	}
	const committed = (await file.exists()) ? await file.text() : null;
	if (committed !== text) {
		throw new Error(
			`The iOS fixture ${name} is out of date. Run \`${UPDATE_COMMAND}\`, then make the Swift tests in apps/ios/Packages/FitAPI pass again.`,
		);
	}
}

/** Replaces what differs between runs; the same id keeps the same stand-in. */
function createNormalizer() {
	const ids = new Map<string, string>();
	const standIn = (id: string) => {
		const known = ids.get(id);
		if (known) return known;
		const next = `00000000-0000-4000-8000-${String(ids.size + 1).padStart(12, "0")}`;
		ids.set(id, next);
		return next;
	};
	return (text: string) =>
		text
			.replace(UUID, standIn)
			// SQLite's own clock, which setSystemTime does not reach.
			.replace(/\d{4}-\d\d-\d\d \d\d:\d\d:\d\d/g, (value) =>
				value.startsWith("2026-03-") ? value : "2026-03-14 10:00:00",
			)
			// The Markdown export prints it in the server's locale and timezone.
			.replace(/Created: [^\\\n]+/g, "Created: 14/03/2026, 10:00:00")
			.replace(/"apiKey":"[0-9a-f]{32}"/g, '"apiKey":"test-api-key"');
}

// ─── A provider that answers from a script ───────────────────────────────────

type ProviderReply = Record<string, unknown>[] | "hang";
let replies: ProviderReply[] = [];

function providerResponse(reply: ProviderReply): Response {
	const encoder = new TextEncoder();
	return new Response(
		new ReadableStream<Uint8Array>({
			start(controller) {
				if (reply === "hang") return;
				for (const chunk of reply) {
					controller.enqueue(
						encoder.encode(`data: ${JSON.stringify(chunk)}\n\n`),
					);
				}
				controller.enqueue(encoder.encode("data: [DONE]\n\n"));
				controller.close();
			},
		}),
	);
}

const delta = (value: Record<string, unknown>) => ({
	choices: [{ delta: value }],
});
const finish = (reason: string) => ({
	choices: [{ delta: {}, finish_reason: reason }],
	usage: { prompt_tokens: 900, completion_tokens: 40, total_tokens: 940 },
});

const realFetch = globalThis.fetch;
const log = spyOn(console, "log").mockImplementation(() => {});

beforeAll(() => {
	setSystemTime(new Date(NOW));
	initTools();
	globalThis.fetch = (async (input: string | URL | Request) => {
		const url = String(input instanceof Request ? input.url : input);
		if (url.includes("/chat/completions")) {
			const reply = replies.shift();
			if (!reply) throw new Error("Unexpected provider call");
			return providerResponse(reply);
		}
		if (url.endsWith("/api/tags")) {
			return Response.json({ models: [{ name: "kimi-k2.6" }] });
		}
		return Response.json({}, { status: 404 });
	}) as typeof fetch;
});

afterAll(() => {
	setSystemTime();
	globalThis.fetch = realFetch;
	log.mockRestore();
});

// ─── Requests ────────────────────────────────────────────────────────────────

interface Recording {
	name: string;
	method: string;
	path: string;
	requestBody: unknown;
	requestContentType: string | null;
	status: number;
	responseBody: unknown;
	responseText: string | null;
}

function send(
	method: string,
	path: string,
	body?: BodyInit,
	contentType?: string,
) {
	return Promise.resolve(
		api.request(path, {
			method,
			headers: {
				"x-authentik-username": USER,
				"x-authentik-email": "alex@example.com",
				"x-authentik-name": "Alex",
				...(contentType ? { "content-type": contentType } : {}),
			},
			body,
		}),
	);
}

function createRecorder() {
	const recordings: Recording[] = [];
	return {
		recordings,
		async record(
			name: string,
			method: string,
			path: string,
			body?: unknown,
			expectedStatus = 200,
		): Promise<Recording> {
			const raw = body instanceof FormData || body instanceof ArrayBuffer;
			const response = await send(
				method,
				path,
				raw
					? (body as BodyInit)
					: body === undefined
						? undefined
						: JSON.stringify(body),
				body instanceof FormData
					? undefined
					: body instanceof ArrayBuffer
						? "application/octet-stream"
						: body === undefined
							? undefined
							: "application/json",
			);
			const text = await response.text();
			expect(`${name}: ${response.status} ${text}`).toStartWith(
				`${name}: ${expectedStatus} `,
			);
			const isJson = response.headers
				.get("content-type")
				?.startsWith("application/json");
			const recording: Recording = {
				name,
				method,
				path: `/api${path}`,
				requestBody: raw || body === undefined ? null : body,
				requestContentType:
					body instanceof FormData
						? "multipart/form-data"
						: raw
							? "application/octet-stream"
							: body === undefined
								? null
								: "application/json",
				status: response.status,
				responseBody: isJson ? JSON.parse(text) : null,
				responseText: isJson || text === "" ? null : text,
			};
			recordings.push(recording);
			return recording;
		},
	};
}

// ─── Seed ────────────────────────────────────────────────────────────────────

const seededAttachment: TrainerAttachment = {
	id: "attachment-1",
	kind: "image",
	name: "power.png",
	bytes: 4,
	width: 1600,
	height: 900,
	mediaType: "image/png",
};

function seed(): void {
	db.run(
		`INSERT INTO activities
		   (id, date, summary, records, laps, intervals, user_id,
		    strava_activity_id, created_at)
		 VALUES ('activity-1', '2026-03-10', ?, ?, ?, '[]', ?, '123', '2026-03-10 12:00:00')`,
		[
			JSON.stringify(typeExamples.StoredActivity[0].summary),
			JSON.stringify(typeExamples.StoredActivity[0].records),
			JSON.stringify(typeExamples.StoredActivity[0].laps),
			USER,
		],
	);

	const toolCalls = typeExamples.TrainerMessage[0].toolCalls;
	for (const checkin of [
		{
			id: "checkin-1",
			kind: "readiness" as const,
			subject: { type: "date" as const, date: "2026-03-14" },
			createdAt: "2026-03-14T06:00:00.000Z",
		},
		{
			id: "checkin-2",
			kind: "ride_debrief" as const,
			subject: { type: "ride" as const, rideKey: "strava:gone" },
			createdAt: "2026-03-13T06:00:00.000Z",
		},
	]) {
		coachCheckinRepo.insert({
			...checkin,
			userId: USER,
			triggerId: `trigger-${checkin.id}`,
			title: "Readiness",
			body: "Take it easy.",
			toolCalls: toolCalls as never,
		});
	}

	threadRepo.insertWithId("thread-1", USER, "general", "Coach", null);
	attachmentRepo.create({
		...seededAttachment,
		userId: USER,
		data: new Uint8Array([1, 2, 3, 4]),
	});

	crossTrainingSessionRepo.upsert({
		userId: USER,
		date: "2026-03-11",
		startTime: "18:15",
		sport: "WeightTraining",
		name: "Legs",
		durationSeconds: 3000,
		elapsedSeconds: 3300,
		distanceKm: null,
		avgHeartRate: 110,
		maxHeartRate: 150,
		trainingLoad: 41.5,
		kgLifted: 5200.5,
		description: "Squats",
		tags: ["legs"],
		source: "intervals-icu",
		sourceActivityId: "i1",
	});
	trainingNotesRepo.create(USER, {
		type: "feedback",
		text: "Legs were heavy.",
		untilDate: "2026-03-21",
		author: "coach",
		writtenDate: "2026-03-14",
	});
	planRefreshLogRepo.upsert(USER, {
		weekKey: "2026-W11",
		weekStart: "2026-03-09",
		summary: "Three rides.",
		toolCalls: toolCalls as never,
	});
}

/** The body the web client sends, cut to the fields the server reads. */
const chatRequest = {
	threadId: "thread-1",
	streamId: "stream-1",
	messages: [
		{
			id: "message-1",
			role: "user",
			createdAt: NOW,
			parts: [
				{ type: "text", content: "How fresh am I?" },
				{
					type: "image",
					source: {
						type: "url",
						value: `/api/trainer/attachments/${seededAttachment.id}`,
					},
					metadata: { attachment: seededAttachment },
				},
			],
		},
	],
};

const chatReplies: ProviderReply[] = [
	[
		delta({ reasoning: "They ask about " }),
		delta({ reasoning: "form." }),
		delta({ content: "Let me check." }),
		delta({
			tool_calls: [
				{
					index: 0,
					id: "call-1",
					function: { name: "training_load", arguments: '{"da' },
				},
			],
		}),
		delta({ tool_calls: [{ index: 0, function: { arguments: 'ys":3}' } }] }),
		finish("tool_calls"),
	],
	[
		delta({ content: "You are **fresh** " }),
		delta({ content: "– go für it 🚴" }),
		finish("stop"),
	],
];

describe("iOS contract", () => {
	it("exports the shared types", async () => {
		await expectFixture("types.json", typeExamples);
		await expectFixture("enums.json", enumValues);
	});

	it("exports the route table", async () => {
		const routes = new Set(
			api.routes
				.filter((route) => route.method !== "ALL")
				.map((route) => `${route.method} /api${route.path}`),
		);
		await expectFixture("routes.json", [...routes].sort());
	});

	it("exports real exchanges and a real coach run", async () => {
		const normalize = createNormalizer();
		const { record, recordings } = createRecorder();
		seed();

		// The settings come first: the coach run reads the FTP set here.
		await record("Me.get", "GET", "/me");
		await record("Me.updateSettings", "PATCH", "/me/settings", {
			ftp: 256,
			goalEventName: null,
			coachVerbosity: "standard",
			proactive: { kinds: { readiness: false }, maxPushesPerDay: 3 },
		});
		await record("Me.settings", "GET", "/me/settings");
		await record("Me.profileChanges", "GET", "/me/profile-changes");
		await record("Me.athleteEstimates", "GET", "/me/athlete-estimates");
		await record("Me.zones", "GET", "/me/zones");
		await record("Me.setZones", "PUT", "/me/zones", {
			powerZones: [
				{ name: "Z1 Recovery", lower: 0, upper: 150 },
				{ name: "Z2 Endurance", lower: 150, upper: 200 },
				{ name: "Z3 Tempo", lower: 200, upper: 230 },
				{ name: "Z4 Threshold", lower: 230, upper: 270 },
				{ name: "Z5 VO2max", lower: 270, upper: 310 },
				{ name: "Z6 Anaerobic", lower: 310, upper: 400 },
				{ name: "Z7 Sprint", lower: 400, upper: null },
			],
		});
		await record("Me.resetZones", "POST", "/me/zones/reset");
		await record("Me.setTrainingTimezone", "PATCH", "/me/training-timezone", {
			timezone: "Europe/Berlin",
		});
		await record("Me.trainingTimezone", "GET", "/me/training-timezone");
		await record(
			"Me.resetWaxedChain",
			"POST",
			"/me/settings/waxed-chain/reset",
		);

		// Coach run, through the same route and registry as in production.
		replies = structuredClone(chatReplies);
		const chat = await send(
			"POST",
			"/trainer/chat",
			JSON.stringify(chatRequest),
			"application/json",
		);
		expect(chat.status).toBe(200);
		const sse = await chat.text();
		expect(replies).toEqual([]);
		for (const type of [
			"STEP_FINISHED",
			"TOOL_CALL_ARGS",
			"TOOL_RESULT",
			"RUN_FINISHED",
		]) {
			expect(sse).toContain(`"type":"${type}"`);
		}
		const [question, reply] = messageRepo.getAll("thread-1");
		expect(question).toMatchObject({
			id: "message-1",
			role: "user",
			content: "How fresh am I?",
			attachments: [seededAttachment],
		} satisfies Partial<TrainerMessage>);
		expect(reply?.content).toBe(
			"Let me check.\n\nYou are **fresh** – go für it 🚴",
		);
		await expectFixture("chatRequest.json", chatRequest);

		await record("Trainer.models", "GET", "/trainer/models");
		await record(
			"Trainer.history",
			"GET",
			"/trainer/history/thread-1?limit=20",
		);
		await record("Trainer.threads", "GET", "/trainer/threads/general");
		await record("Trainer.exportThread", "GET", "/trainer/export/thread-1");
		await record("Trainer.fork", "POST", "/trainer/fork/thread-1");
		await record("Trainer.compact", "POST", "/trainer/compact/thread-1");
		await record(
			"Trainer.compactionStatus",
			"GET",
			"/trainer/compact/thread-1/status",
		);
		await record(
			"Trainer.createThread",
			"POST",
			"/trainer/threads/activity-1",
			{ name: "Thread 1", coachModel: "z-ai/glm-5.2" },
		);
		await record("Trainer.renameThread", "PATCH", "/trainer/threads/thread-1", {
			name: "Form",
		});
		await record(
			"Trainer.setThreadModel",
			"PATCH",
			"/trainer/threads/thread-1",
			{ coachModel: "z-ai/glm-5.2" },
		);
		await record(
			"Trainer.appendMessages",
			"POST",
			"/trainer/history/thread-1/messages",
			{
				messages: [
					{ id: "message-2", role: "user", content: "Discuss this." },
					{
						id: "message-3",
						role: "assistant",
						content: "Sure.",
						toolCalls: typeExamples.TrainerMessage[0].toolCalls,
					},
				],
			},
		);
		await record(
			"Trainer.deleteMessage",
			"DELETE",
			"/trainer/history/thread-1/messages/message-3",
		);
		await record(
			"Trainer.truncateAfter",
			"DELETE",
			"/trainer/history/thread-1/after/message-1",
		);

		replies = ["hang"];
		const watching = await send(
			"POST",
			"/trainer/chat",
			JSON.stringify({ ...chatRequest, streamId: "stream-2" }),
			"application/json",
		);
		await record("Trainer.cancelRun", "DELETE", "/trainer/chat/stream-2");
		await watching.text();
		await record("Trainer.deleteThread", "DELETE", "/trainer/threads/thread-1");

		const form = new FormData();
		form.append(
			"file",
			new File(["image"], "ride.jpg", { type: "image/jpeg" }),
		);
		form.append("width", "1600");
		form.append("height", "900");
		await record(
			"Trainer.uploadAttachment",
			"POST",
			"/trainer/attachments",
			form,
			201,
		);

		await record("Activities.list", "GET", "/activities");
		await record("Activities.get", "GET", "/activities/activity-1");
		await record(
			"Activities.updateIntervals",
			"PATCH",
			"/activities/activity-1/intervals",
			{
				intervals: typeExamples.StoredActivity[0].intervals,
				intervalMinutes: "8",
				customRanges: [[60, 540.5]],
			},
		);
		await record(
			"Activities.uploadFit",
			"POST",
			"/activities/fit",
			encodeTestFit("2024-05-01T08:00:00Z"),
			201,
		);
		await record(
			"Heatmap.get",
			"GET",
			"/heatmap?startDate=2026-03-01&endDate=2026-03-31",
		);
		await record(
			"Health.stats",
			"GET",
			"/health?startDate=2026-03-01&endDate=2026-03-31",
		);
		await record(
			"Activities.delete",
			"DELETE",
			"/activities/activity-1",
			undefined,
			204,
		);
		await record(
			"Error.notFound",
			"GET",
			"/activities/activity-1",
			undefined,
			404,
		);

		await record(
			"Coach.checkins",
			"GET",
			"/coach/checkins?limit=1&kind=readiness",
		);
		await record("Coach.checkin", "GET", "/coach/checkins/checkin-2");
		await record("Coach.unreadCount", "GET", "/coach/checkins/unread-count");
		await record("Coach.markRead", "POST", "/coach/checkins/checkin-1/read");
		await record("Coach.dismiss", "POST", "/coach/checkins/checkin-1/dismiss");
		await record("Coach.markAllRead", "POST", "/coach/checkins/read-all");

		await record("Plan.get", "GET", "/plan");
		await record("Plan.getAround", "GET", "/plan?date=2026-03-14");
		await record("Today.get", "GET", "/today");
		await record("Sessions.list", "GET", "/sessions");
		await record("TrainingState.notes", "GET", "/training-state/notes");
		const created = await record(
			"TrainingState.createNote",
			"POST",
			"/training-state/notes",
			{
				type: "constraint",
				text: "No riding on Mondays.",
				untilDate: "2026-04-01",
			},
			201,
		);
		const { note } = created.responseBody as { note: { id: string } };
		await record(
			"TrainingState.updateNote",
			"PATCH",
			`/training-state/notes/${note.id}`,
			{ text: "No riding on Tuesdays.", untilDate: null },
		);
		await record(
			"TrainingState.deleteNote",
			"DELETE",
			`/training-state/notes/${note.id}`,
		);
		await record(
			"TrainingState.refreshLog",
			"GET",
			"/training-state/refresh-log",
		);

		await record("Strava.status", "GET", "/strava/status");
		await record("Wahoo.status", "GET", "/wahoo/status");
		await record("Google.status", "GET", "/google/status");
		await record("IntervalsIcu.status", "GET", "/intervals-icu/status");
		await record("Igpsport.status", "GET", "/igpsport/status");
		await record(
			"HealthAutoExport.generateKey",
			"POST",
			"/health-auto-export/generate-key",
		);
		await record(
			"HealthAutoExport.status",
			"GET",
			"/health-auto-export/status",
		);
		await record("HealthAutoExport.clear", "DELETE", "/health-auto-export");

		await expectFixture("chat.sse", normalize(sse));
		await expectFixture(
			"recordings.json",
			JSON.parse(normalize(JSON.stringify(recordings))),
		);
	});
});
