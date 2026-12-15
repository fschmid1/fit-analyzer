import type {
	SaveTrainerHistoryBody,
	TrainerMessage,
} from "@fit-analyzer/shared";
import { AVAILABLE_MODELS, isKnownTextOnlyModel } from "@fit-analyzer/shared";
import { convertMessagesToModelMessages } from "@tanstack/ai";
import { Hono } from "hono";
import { db } from "../db.js";
import { requestActivityAnalysis } from "../lib/activityAnalysis.js";
import { activityAnalysisRepo } from "../lib/activityAnalysisRepo.js";
import {
	hydrateAttachmentSources,
	stripImageParts,
} from "../lib/attachmentPayload.js";
import { buildCoachSystemPrompt } from "../lib/coachSystemPrompt.js";
import {
	persistCoachReply,
	userTurnFromUiMessages,
} from "../lib/coachTurnPersistence.js";
import {
	compactMessages,
	messageTokenLength,
} from "../lib/compactionEngine.js";
import { getUserId } from "../lib/getUserId.js";
import { messageRepo } from "../lib/messageRepo.js";
import { getOllamaModels } from "../lib/ollamaModelCache.js";
import {
	parseCoachingMarkdown,
	serializeCoachingMarkdown,
} from "../lib/parseCoachingMarkdown.js";
import {
	fetchCompactionSummary,
	getKimiRequestMetadata,
	getProviderConfig,
	resolveThreadModel,
	sanitizeMessagesForModel,
} from "../lib/providerConfig.js";
import { threadRepo } from "../lib/threadRepo.js";
import { expireCoachThreads } from "../lib/threadExpiry.js";
import { getToolDefinitions } from "../lib/tools/registry.js";
import { withSettledResult } from "../lib/trainerLoopAccumulator.js";
import {
	cancelTrainerStream,
	createTrainerStreamConsumer,
	findActiveTrainerStreamId,
	hasActiveTrainerStream,
	startTrainerStreamProducer,
	verifyStreamOwner,
} from "../lib/trainerStreamRegistry.js";
import { createTrainerToolLoop } from "../lib/trainerToolLoop.js";

type TrainerChatRequestBody = {
	messages?: Parameters<typeof convertMessagesToModelMessages>[0];
	threadId?: unknown;
	conversationId?: unknown;
	streamId?: unknown;
};

function getStringBodyValue(value: unknown): string | undefined {
	return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

// Active compaction requests by user/thread. Prevents duplicate concurrent
// compactions and gives the UI a way to know that work is in progress.
const activeCompactions = new Map<string, Promise<unknown>>();
function compactionKey(userId: string, threadId: string) {
	return `${userId}:${threadId}`;
}

const trainer = new Hono();

// ─── Activity analysis ───────────────────────────────────────────────────────
// The analysis itself lives in lib/activityAnalysis.ts: the server runs it and
// persists it whether or not a client is attached. This route only decides
// which run a client gets to watch.

trainer.post("/analyze/:activityId", (c) => {
	let userId: string;
	try {
		userId = getUserId(c);
	} catch {
		return c.json(
			{ error: "Unauthorized — missing x-authentik-username header" },
			401,
		);
	}

	const { activityId } = c.req.param();
	if (!activityAnalysisRepo.getState(activityId, userId)) {
		return c.json({ error: "Activity not found" }, 404);
	}

	// Without `regenerate` a run already in flight is joined, so a page that
	// reopens mid-analysis watches the same run instead of starting another.
	const streamId = requestActivityAnalysis(userId, activityId, {
		regenerate: c.req.query("regenerate") === "true",
	});

	return new Response(createTrainerStreamConsumer(streamId), {
		headers: {
			"Content-Type": "text/event-stream",
			"Cache-Control": "no-cache",
			Connection: "keep-alive",
		},
	});
});

// ─── Server-owned coach turns ────────────────────────────────────────────────

// ─── Chat streaming ───────────────────────────────────────────────────────────

trainer.post("/chat", async (c) => {
	let userId: string;
	try {
		userId = getUserId(c);
	} catch {
		return c.json(
			{ error: "Unauthorized — missing x-authentik-username header" },
			401,
		);
	}
	const body: TrainerChatRequestBody = await c.req.json();
	const streamId = getStringBodyValue(body.streamId) ?? crypto.randomUUID();

	const threadId = getStringBodyValue(body.threadId);
	const thread = threadId ? threadRepo.getById(userId, threadId) : null;
	const model = await resolveThreadModel(thread, userId);
	const providerConfig = await getProviderConfig(model);

	if (!providerConfig.apiKey) {
		return c.json(
			{ error: `${providerConfig.apiKeyEnvName} is not configured` },
			500,
		);
	}
	const apiKey = providerConfig.apiKey;

	// Attachment travel rule (ADR-0001 + apps/server/CONTEXT.md): resolve
	// attachment URL refs to inline base64 so providers receive bytes they
	// can't fetch (the attachment endpoint is auth-gated). For known
	// text-only models, strip image parts entirely — the user still sees
	// them (persisted refs + UI chip), the provider never does.
	let modelMessages = convertMessagesToModelMessages(
		sanitizeMessagesForModel(body.messages ?? []),
	);
	modelMessages = hydrateAttachmentSources(modelMessages, db, userId);
	if (isKnownTextOnlyModel(model) === true) {
		modelMessages = stripImageParts(modelMessages);
	}

	if (hasActiveTrainerStream(streamId)) {
		if (!verifyStreamOwner(streamId, userId)) {
			return c.json({ error: "Stream not found or already completed" }, 404);
		}
	} else {
		const systemPrompt = await buildCoachSystemPrompt(userId);
		const tools = getToolDefinitions();
		const metadata = providerConfig.includeReasoning
			? getKimiRequestMetadata(
					userId,
					getStringBodyValue(body.threadId),
					getStringBodyValue(body.conversationId),
				)
			: undefined;

		// The run belongs to the server, not to this request: it outlives the
		// connection and both of its turns are stored here. Storing the
		// athlete's turn first means a reply that arrives after the athlete
		// leaves still lands under the question it answers.
		const userTurn = thread
			? userTurnFromUiMessages(body.messages ?? [])
			: null;
		if (thread && userTurn) {
			messageRepo.appendIfAbsent(thread.id, [userTurn]);
		}

		startTrainerStreamProducer(streamId, userId, thread?.id, (abortSignal) =>
			withSettledResult(
				createTrainerToolLoop({
					baseUrl: providerConfig.baseUrl,
					apiKey,
					model,
					systemPrompt,
					messages: modelMessages,
					provider: providerConfig.provider,
					includeReasoning: providerConfig.includeReasoning,
					metadata,
					threadId: thread?.id,
					userId,
					tools,
					abortSignal,
				}),
				(result, outcome) => {
					if (thread) persistCoachReply(thread.id, userTurn, result, outcome);
				},
			),
		);
	}

	return new Response(createTrainerStreamConsumer(streamId), {
		headers: {
			"Content-Type": "text/event-stream",
			"Cache-Control": "no-cache",
			Connection: "keep-alive",
		},
	});
});

trainer.get("/chat/:streamId", async (c) => {
	const { streamId } = c.req.param();

	let userId: string;
	try {
		userId = getUserId(c);
	} catch {
		return c.json(
			{ error: "Unauthorized — missing x-authentik-username header" },
			401,
		);
	}

	if (!verifyStreamOwner(streamId, userId)) {
		return c.json({ error: "Stream not found or already completed" }, 404);
	}

	if (hasActiveTrainerStream(streamId)) {
		return new Response(createTrainerStreamConsumer(streamId), {
			headers: {
				"Content-Type": "text/event-stream",
				"Cache-Control": "no-cache",
				Connection: "keep-alive",
			},
		});
	}

	return c.json({ error: "Stream not found or already completed" }, 404);
});

// ─── Cancel active stream ──────────────────────────────────────────────────────

trainer.delete("/chat/:streamId", (c) => {
	const { streamId } = c.req.param();

	let userId: string;
	try {
		userId = getUserId(c);
	} catch {
		return c.json(
			{ error: "Unauthorized — missing x-authentik-username header" },
			401,
		);
	}

	if (!verifyStreamOwner(streamId, userId)) {
		return c.json({ error: "Stream not found or already completed" }, 404);
	}

	const cancelled = cancelTrainerStream(streamId);
	return c.json({ cancelled });
});

// ─── Models ───────────────────────────────────────────────────────────────────

trainer.get("/models", async (c) => {
	const openRouterModels = AVAILABLE_MODELS.filter(
		(m) => m.provider === "openrouter",
	);
	const ollamaModels = await getOllamaModels();
	return c.json({ models: [...openRouterModels, ...ollamaModels] });
});

// ─── Thread CRUD ──────────────────────────────────────────────────────────────

trainer.get("/threads/:activityId", (c) => {
	const userId = getUserId(c);
	const { activityId } = c.req.param();
	// Sweep before listing so an expired Coach thread never flashes back in.
	expireCoachThreads();
	const threads = threadRepo.listByActivity(userId, activityId);
	return c.json({ threads });
});

// Query whether a thread is currently being compacted. The UI polls this
// after triggering a compaction so it can show an in-progress indicator.
trainer.get("/compact/:threadId/status", (c) => {
	const userId = getUserId(c);
	const { threadId } = c.req.param();
	const running = activeCompactions.has(compactionKey(userId, threadId));
	return c.json({ running });
});

trainer.post("/threads/:activityId", async (c) => {
	const userId = getUserId(c);
	const { activityId } = c.req.param();
	const body = await c.req.json().catch(() => ({}));
	const name: string = (body.name as string | undefined)?.trim() || "Thread 1";
	const model: string | undefined = (
		body.coachModel as string | undefined
	)?.trim();
	const known =
		model &&
		(AVAILABLE_MODELS.find((m) => m.id === model) ||
			(await getOllamaModels()).some((m) => m.id === model));
	const coachModel = known ? model : null;
	const thread = threadRepo.create(userId, activityId, name, coachModel);
	return c.json({ thread });
});

trainer.patch("/threads/:threadId", async (c) => {
	const userId = getUserId(c);
	const { threadId } = c.req.param();
	const body = await c.req.json();
	const name: string | undefined = (body.name as string | undefined)?.trim();
	const model: string | undefined = (
		body.coachModel as string | undefined
	)?.trim();
	const contextTokens: number | undefined =
		typeof body.contextTokens === "number" &&
		Number.isFinite(body.contextTokens)
			? Math.max(0, Math.floor(body.contextTokens))
			: undefined;
	if (!name && !model && contextTokens === undefined)
		return c.json(
			{ error: "Name, coachModel or contextTokens is required" },
			400,
		);
	if (name) threadRepo.rename(userId, threadId, name);
	if (model) {
		const known =
			AVAILABLE_MODELS.find((m) => m.id === model) ||
			(await getOllamaModels()).some((m) => m.id === model);
		const coachModel = known ? model : null;
		threadRepo.updateModel(userId, threadId, coachModel);
	}
	if (contextTokens !== undefined) {
		threadRepo.updateContextTokens(userId, threadId, contextTokens);
	}
	return c.json({ ok: true });
});

trainer.delete("/threads/:threadId", (c) => {
	const userId = getUserId(c);
	const { threadId } = c.req.param();
	threadRepo.delete(userId, threadId);
	return c.json({ ok: true });
});

// ─── Thread history ───────────────────────────────────────────────────────────

// In-memory cache for thread token counts. We recalculate on demand, but a
// short TTL prevents repeated full-message scans for frequently refreshed UIs.
const threadTokenCache = new Map<
	string,
	{ tokens: number; expiresAt: number }
>();
const TOKEN_CACHE_TTL_MS = 60_000;

function countThreadContextTokens(
	threadId: string,
	messages: TrainerMessage[],
): number {
	const cached = threadTokenCache.get(threadId);
	if (cached && cached.expiresAt > Date.now()) {
		return cached.tokens;
	}
	const tokens = messages.reduce((sum, m) => sum + messageTokenLength(m), 0);
	threadTokenCache.set(threadId, {
		tokens,
		expiresAt: Date.now() + TOKEN_CACHE_TTL_MS,
	});
	return tokens;
}

trainer.get("/history/:threadId", (c) => {
	const userId = getUserId(c);
	const { threadId } = c.req.param();
	const thread = threadRepo.getById(userId, threadId);
	if (!thread) {
		return c.json({
			threadId,
			messages: [],
			updatedAt: new Date().toISOString(),
			nextCursor: null,
			hasMore: false,
			total: 0,
			activeStreamId: null,
		});
	}

	const DEFAULT_PAGE_SIZE = 20;
	const MAX_PAGE_SIZE = 100;
	const rawLimit = Number(c.req.query("limit"));
	const limit =
		Number.isFinite(rawLimit) && rawLimit > 0
			? Math.min(MAX_PAGE_SIZE, Math.floor(rawLimit))
			: DEFAULT_PAGE_SIZE;
	const cursor = c.req.query("cursor") ?? null;

	const page = messageRepo.getPage(thread.id, cursor, limit);
	const contextTokens =
		thread.contextTokens != null
			? thread.contextTokens
			: countThreadContextTokens(thread.id, page.messages);

	return c.json({
		threadId,
		messages: page.messages,
		updatedAt: thread.updatedAt,
		nextCursor: page.nextCursor,
		hasMore: page.hasMore,
		total: page.total,
		contextTokens,
		activeStreamId: findActiveTrainerStreamId(thread.id),
	});
});

trainer.put("/history/:threadId", async (c) => {
	const userId = getUserId(c);
	const { threadId } = c.req.param();
	const thread = threadRepo.getById(userId, threadId);
	if (!thread) return c.json({ error: "Thread not found" }, 404);

	const body: SaveTrainerHistoryBody = await c.req.json();
	const messages: TrainerMessage[] = body.messages ?? [];

	messageRepo.replaceAll(threadId, messages);

	return c.json({ ok: true });
});

// ─── Compact / fork ───────────────────────────────────────────────────────────

trainer.post("/compact/:threadId", async (c) => {
	const userId = getUserId(c);
	const { threadId } = c.req.param();

	// Prevent duplicate concurrent compaction for the same user/thread.
	const key = compactionKey(userId, threadId);
	const existing = activeCompactions.get(key);
	if (existing) {
		try {
			await existing;
		} catch {
			/* ignore previous errors */
		}
	}

	const sourceThread = threadRepo.getById(userId, threadId);
	if (!sourceThread) return c.json({ error: "Thread not found" }, 404);

	const allMessages = messageRepo.getAll(threadId);

	const model = await resolveThreadModel(sourceThread, userId);
	const providerConfig = await getProviderConfig(model);

	if (!providerConfig.apiKey) {
		return c.json(
			{ error: `${providerConfig.apiKeyEnvName} is not configured` },
			500,
		);
	}

	const compactionPromise = (async () => {
		const result = await compactMessages(allMessages, {
			fetchSummary: (prompt, abortSignal) =>
				fetchCompactionSummary(providerConfig, model, prompt, abortSignal),
			abortSignal: c.req.raw.signal,
		});

		if (!result.compacted) {
			return {
				thread: { ...sourceThread, messageCount: allMessages.length },
				messages: allMessages,
				compacted: false as const,
			};
		}

		const forkId = crypto.randomUUID();
		const forkName = `${sourceThread.name} · Compacted`;

		threadRepo.transaction(() => {
			threadRepo.insertWithId(
				forkId,
				userId,
				sourceThread.activityId,
				forkName,
				sourceThread.coachModel,
			);
			messageRepo.insertMany(forkId, result.messages);
		});

		const forkThread = threadRepo.getById(userId, forkId);
		if (!forkThread) throw new Error("Compaction fork thread vanished");

		return {
			thread: { ...forkThread, messageCount: result.messages.length },
			messages: result.messages,
			compacted: true as const,
			removed: result.removed,
		};
	})();

	activeCompactions.set(key, compactionPromise);
	try {
		const result = await compactionPromise;
		return c.json(result);
	} catch (err) {
		const details = err instanceof Error ? err.message : String(err);
		return c.json({ error: "Compaction failed", details }, 500);
	} finally {
		activeCompactions.delete(key);
	}
});

// ─── Fork ─────────────────────────────────────────────────────────────────────

trainer.post("/fork/:threadId", async (c) => {
	const userId = getUserId(c);
	const { threadId } = c.req.param();

	const sourceThread = threadRepo.getById(userId, threadId);
	if (!sourceThread) return c.json({ error: "Thread not found" }, 404);

	const allMessages = messageRepo.getAll(threadId);

	const forkId = crypto.randomUUID();
	const forkName = `${sourceThread.name} \u00b7 Copy`;

	// Give every message a fresh ID so the fork can diverge independently
	const newMessages = allMessages.map((m) => ({
		...m,
		id: crypto.randomUUID(),
	}));

	threadRepo.transaction(() => {
		threadRepo.insertWithId(
			forkId,
			userId,
			sourceThread.activityId,
			forkName,
			sourceThread.coachModel,
		);
		messageRepo.insertMany(forkId, newMessages);
	});

	const forkThread = threadRepo.getById(userId, forkId);
	if (!forkThread) throw new Error("Fork thread vanished");

	return c.json({
		thread: { ...forkThread, messageCount: newMessages.length },
	});
});

// ─── Import ───────────────────────────────────────────────────────────────────

trainer.post("/import", async (c) => {
	const userId = getUserId(c);
	const body = await c.req.parseBody();
	const file = body.file;
	const threadId = body.threadId as string | undefined;

	if (!file || typeof file === "string")
		return c.json({ error: "No file uploaded" }, 400);

	const raw = await (file as File).text();
	if (!raw.trim()) return c.json({ error: "File is empty" }, 400);

	const messages = parseCoachingMarkdown(raw);
	if (messages.length === 0) {
		return c.json(
			{
				error: "No messages found — is this a valid ChatGPT markdown export?",
			},
			400,
		);
	}

	let targetThreadId = threadId;

	if (targetThreadId) {
		const thread = threadRepo.getById(userId, targetThreadId);
		if (!thread) return c.json({ error: "Thread not found" }, 404);
		messageRepo.replaceAll(targetThreadId, messages);
	} else {
		const newThreadId = crypto.randomUUID();
		// Create the thread and seed its messages atomically — a crash
		// between the two would leave an empty thread.
		threadRepo.transaction(() => {
			threadRepo.insertWithId(
				newThreadId,
				userId,
				"general",
				"Imported Chat",
				null,
			);
			messageRepo.replaceAll(newThreadId, messages);
		});
		targetThreadId = newThreadId;
	}

	return c.json({ imported: messages.length, threadId: targetThreadId });
});

// ─── Export ───────────────────────────────────────────────────────────────────

/** Replace characters disallowed in HTTP `filename="…"` with ASCII fallbacks. */
function toAsciiFilenameBase(name: string): string {
	const ascii = name
		.replace(/[^\x20-\x7e]+/g, "_") // collapse any non-ASCII to underscore
		.replace(/[\\/:*?"<>|]+/g, "_")
		.replace(/\s+/g, "_")
		.slice(0, 80);
	return ascii || "thread";
}

trainer.get("/export/:threadId", async (c) => {
	const userId = getUserId(c);
	const { threadId } = c.req.param();

	const thread = threadRepo.getById(userId, threadId);
	if (!thread) return c.json({ error: "Thread not found" }, 404);

	const messages = messageRepo.getAll(threadId);
	if (messages.length === 0) {
		return c.json({ error: "Thread has no messages to export" }, 400);
	}

	const markdown = serializeCoachingMarkdown(messages, {
		title: thread.name,
		coachModel: thread.coachModel,
		createdAt: thread.createdAt,
	});

	// RFC 6266 + RFC 5987: ship an ASCII fallback in filename="…", and the
	// real (possibly unicode) name in filename*=UTF-8"…". All modern browsers
	// honour filename* when present.
	const safeName = `${thread.name.trim() || "thread"}.md`;
	const asciiBase = toAsciiFilenameBase(`${thread.name.trim() || "thread"}.md`);
	const disposition =
		`attachment; filename="${asciiBase}"; ` +
		`filename*=UTF-8''${encodeURIComponent(safeName)}`;

	return new Response(markdown, {
		headers: {
			"Content-Type": "text/markdown; charset=utf-8",
			"Content-Disposition": disposition,
			"Cache-Control": "no-store",
		},
	});
});

export { trainer };
