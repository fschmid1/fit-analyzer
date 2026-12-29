import type {
	AppendTrainerMessagesBody,
	TrainerMessage,
} from "@fit-analyzer/shared";
import {
	AVAILABLE_MODELS,
	GENERAL_ACTIVITY_ID,
	isKnownTextOnlyModel,
} from "@fit-analyzer/shared";
import { convertMessagesToModelMessages } from "@tanstack/ai";
import { Hono } from "hono";
import { db } from "../db.js";
import {
	analysisStreamId,
	requestActivityAnalysis,
} from "../lib/activityAnalysis.js";
import { activityAnalysisRepo } from "../lib/activityAnalysisRepo.js";
import {
	hydrateAttachmentSources,
	stripImageParts,
} from "../lib/attachmentPayload.js";
import { markCoachOnboarded } from "../lib/coachSettings.js";
import { buildCoachSystemPrompt } from "../lib/coachSystemPrompt.js";
import {
	persistCoachReply,
	userTurnFromUiMessages,
} from "../lib/coachTurnPersistence.js";
import { compactMessages } from "../lib/compactionEngine.js";
import { getUserId } from "../lib/getUserId.js";
import { MessageIdConflictError, messageRepo } from "../lib/messageRepo.js";
import { getOllamaModels } from "../lib/ollamaModelCache.js";
import { serializeCoachingMarkdown } from "../lib/parseCoachingMarkdown.js";
import {
	fetchCompactionSummary,
	getKimiRequestMetadata,
	getProviderConfig,
	resolveThreadModel,
	sanitizeMessagesForModel,
} from "../lib/providerConfig.js";
import { toModelHistory } from "../lib/threadModelHistory.js";
import { threadRepo } from "../lib/threadRepo.js";
import { expireCoachThreads } from "../lib/threadExpiry.js";
import { createThreadRuns } from "../lib/threadRuns.js";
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

const threadRuns = createThreadRuns(cancelTrainerStream);

/** Watch a run from its first chunk; closing the response only detaches. */
function streamResponse(streamId: string): Response {
	return new Response(createTrainerStreamConsumer(streamId), {
		headers: {
			"Content-Type": "text/event-stream",
			"Cache-Control": "no-cache",
			Connection: "keep-alive",
		},
	});
}

const trainer = new Hono();

// ─── Activity analysis ───────────────────────────────────────────────────────
// The analysis itself lives in lib/activityAnalysis.ts: the server runs it and
// persists it whether or not a client is attached. This route only decides
// which run a client gets to watch.

trainer.post("/analyze/:activityId", (c) => {
	const userId = getUserId(c);

	const { activityId } = c.req.param();
	if (!activityAnalysisRepo.getState(activityId, userId)) {
		return c.json({ error: "Activity not found" }, 404);
	}

	// Without `regenerate` a run already in flight is joined, so a page that
	// reopens mid-analysis watches the same run instead of starting another.
	const streamId = requestActivityAnalysis(userId, activityId, {
		regenerate: c.req.query("regenerate") === "true",
	});

	return streamResponse(streamId);
});

// Watch the run in flight without ever starting one: a client that lost its
// connection cannot tell whether the analysis ended meanwhile, and posting
// again would then begin a new one.
trainer.get("/analyze/:activityId", (c) => {
	const streamId = analysisStreamId(getUserId(c), c.req.param("activityId"));
	if (!streamId) return c.json({ error: "No analysis is running" }, 404);
	return streamResponse(streamId);
});

// Stop the run in flight. The previous report, if any, is kept.
trainer.delete("/analyze/:activityId", (c) => {
	const streamId = analysisStreamId(getUserId(c), c.req.param("activityId"));
	if (!streamId || !cancelTrainerStream(streamId)) {
		return c.json({ error: "No analysis is running" }, 404);
	}
	return c.json({ cancelled: true });
});

// ─── Chat streaming ───────────────────────────────────────────────────────────

trainer.post("/chat", async (c) => {
	const userId = getUserId(c);
	const body: TrainerChatRequestBody = await c.req.json();
	const messages = body.messages ?? [];
	const streamId = getStringBodyValue(body.streamId) ?? crypto.randomUUID();

	if (hasActiveTrainerStream(streamId)) {
		if (!verifyStreamOwner(streamId, userId)) {
			return c.json({ error: "Stream not found or already completed" }, 404);
		}
		return streamResponse(streamId);
	}

	const threadId = getStringBodyValue(body.threadId);
	const thread = threadId ? threadRepo.getById(userId, threadId) : null;
	if (threadId && !thread) return c.json({ error: "Thread not found" }, 404);

	// The run belongs to the server, not to this request: it outlives the
	// connection and both of its turns are stored here. Storing the athlete's
	// turn first means a run that fails, or a reply that arrives after the
	// athlete leaves, still has the question it answers.
	const userTurn = thread ? userTurnFromUiMessages(messages) : null;
	if (thread && userTurn) {
		try {
			messageRepo.appendIfAbsent(thread.id, [userTurn]);
		} catch (error) {
			if (!(error instanceof MessageIdConflictError)) throw error;
			return c.json({ error: error.message }, 409);
		}
	}
	const run = thread
		? threadRuns.begin(streamId, thread.id, userTurn?.id)
		: null;

	async function* runCoach(abortSignal: AbortSignal) {
		const model = await resolveThreadModel(thread, userId);
		const { apiKey, apiKeyEnvName, baseUrl, provider, includeReasoning } =
			await getProviderConfig(model);
		if (!apiKey) throw new Error(`${apiKeyEnvName} is not configured`);

		const systemPrompt = await buildCoachSystemPrompt(userId);

		// The stored thread is the history the model reads. The client's copy is
		// only a window on it, without the results of tools it watched live.
		let modelMessages =
			thread && userTurn
				? toModelHistory(messageRepo.getAll(thread.id), userTurn.id)
				: convertMessagesToModelMessages(sanitizeMessagesForModel(messages));

		// Attachment travel rule (ADR-0001 + apps/server/CONTEXT.md): resolve
		// attachment URL refs to inline base64 so providers receive bytes they
		// can't fetch (the attachment endpoint is auth-gated). For known
		// text-only models, strip image parts entirely — the user still sees
		// them (persisted refs + UI chip), the provider never does.
		modelMessages = hydrateAttachmentSources(modelMessages, db, userId);
		if (isKnownTextOnlyModel(model) === true) {
			modelMessages = stripImageParts(modelMessages);
		}

		yield* createTrainerToolLoop({
			baseUrl,
			apiKey,
			model,
			systemPrompt,
			messages: modelMessages,
			provider,
			includeReasoning,
			metadata: includeReasoning
				? getKimiRequestMetadata(
						userId,
						threadId,
						getStringBodyValue(body.conversationId),
					)
				: undefined,
			threadId: thread?.id,
			userId,
			tools: getToolDefinitions(),
			abortSignal,
		});
	}

	// Preparing the prompt is part of the run, so a client can attach to it or
	// stop it from the first moment.
	startTrainerStreamProducer(streamId, userId, thread?.id, (abortSignal) =>
		withSettledResult(runCoach(abortSignal), (result, outcome) => {
			if (!thread || !run) return;
			if (threadRuns.settle(run, result.messageId)) {
				persistCoachReply(thread.id, userTurn, result, outcome);
			}
		}),
	);

	return streamResponse(streamId);
});

trainer.get("/chat/:streamId", async (c) => {
	const { streamId } = c.req.param();

	const userId = getUserId(c);

	if (!verifyStreamOwner(streamId, userId)) {
		return c.json({ error: "Stream not found or already completed" }, 404);
	}

	if (hasActiveTrainerStream(streamId)) return streamResponse(streamId);

	return c.json({ error: "Stream not found or already completed" }, 404);
});

// ─── Cancel active stream ──────────────────────────────────────────────────────

trainer.delete("/chat/:streamId", (c) => {
	const { streamId } = c.req.param();

	const userId = getUserId(c);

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
	if (activityId === GENERAL_ACTIVITY_ID) markCoachOnboarded(userId);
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
	if (!name && !model)
		return c.json({ error: "Name or coachModel is required" }, 400);
	if (!threadRepo.getById(userId, threadId))
		return c.json({ error: "Thread not found" }, 404);
	if (name) threadRepo.rename(userId, threadId, name);
	if (model) {
		const known =
			AVAILABLE_MODELS.find((m) => m.id === model) ||
			(await getOllamaModels()).some((m) => m.id === model);
		const coachModel = known ? model : null;
		threadRepo.updateModel(userId, threadId, coachModel);
	}
	return c.json({ ok: true });
});

trainer.delete("/threads/:threadId", (c) => {
	const userId = getUserId(c);
	const { threadId } = c.req.param();
	if (threadRepo.getById(userId, threadId)) {
		threadRuns.discardThread(threadId);
		threadRepo.delete(userId, threadId);
	}
	return c.json({ ok: true });
});

// ─── Thread history ───────────────────────────────────────────────────────────

trainer.get("/history/:threadId", (c) => {
	const userId = getUserId(c);
	const { threadId } = c.req.param();
	const thread = threadRepo.getById(userId, threadId);
	if (!thread) return c.json({ error: "Thread not found" }, 404);

	const DEFAULT_PAGE_SIZE = 20;
	const MAX_PAGE_SIZE = 100;
	const rawLimit = Number(c.req.query("limit"));
	const limit =
		Number.isFinite(rawLimit) && rawLimit > 0
			? Math.min(MAX_PAGE_SIZE, Math.floor(rawLimit))
			: DEFAULT_PAGE_SIZE;
	const cursor = c.req.query("cursor") ?? null;

	const page = messageRepo.getPage(thread.id, cursor, limit);
	return c.json({
		threadId,
		thread,
		messages: page.messages,
		updatedAt: thread.updatedAt,
		nextCursor: page.nextCursor,
		hasMore: page.hasMore,
		total: page.total,
		activeStreamId: findActiveTrainerStreamId(thread.id),
	});
});

function isAppendableMessage(value: unknown): value is TrainerMessage {
	if (typeof value !== "object" || value === null) return false;
	const m = value as Partial<Record<keyof TrainerMessage, unknown>>;
	return (
		typeof m.id === "string" &&
		m.id !== "" &&
		(m.role === "user" || m.role === "assistant") &&
		typeof m.content === "string" &&
		(m.toolCalls === undefined || Array.isArray(m.toolCalls))
	);
}

// Append finished messages without running the coach (e.g. handing an
// activity analysis over to a thread). Sending the same ids twice is harmless.
trainer.post("/history/:threadId/messages", async (c) => {
	const userId = getUserId(c);
	const { threadId } = c.req.param();
	const thread = threadRepo.getById(userId, threadId);
	if (!thread) return c.json({ error: "Thread not found" }, 404);

	const body: Partial<AppendTrainerMessagesBody> = await c.req
		.json()
		.catch(() => ({}));
	if (
		!Array.isArray(body?.messages) ||
		!body.messages.every(isAppendableMessage)
	) {
		return c.json({ error: "Invalid messages" }, 400);
	}

	const createdAt = new Date().toISOString();
	try {
		messageRepo.appendIfAbsent(
			thread.id,
			body.messages.map(({ id, role, content, toolCalls }) => ({
				id,
				role,
				content,
				createdAt,
				toolCalls,
			})),
		);
	} catch (error) {
		if (!(error instanceof MessageIdConflictError)) throw error;
		return c.json({ error: error.message }, 409);
	}
	return c.json({ ok: true });
});

// Cut the thread back to `messageId`, which is kept. Any run still going for
// the thread was answering a history that no longer exists, so it is cancelled
// and its reply dropped.
trainer.delete("/history/:threadId/after/:messageId", (c) => {
	const userId = getUserId(c);
	const { threadId, messageId } = c.req.param();
	if (!threadRepo.getById(userId, threadId))
		return c.json({ error: "Thread not found" }, 404);

	threadRuns.discardThread(threadId);
	const deleted = messageRepo.truncateAfter(userId, threadId, messageId);
	return c.json({ deleted });
});

trainer.delete("/history/:threadId/messages/:messageId", (c) => {
	const userId = getUserId(c);
	const { threadId, messageId } = c.req.param();
	if (!threadRepo.getById(userId, threadId))
		return c.json({ error: "Thread not found" }, 404);

	threadRuns.messageDeleted(threadId, messageId);
	const deleted = messageRepo.deleteMessage(userId, threadId, messageId);
	return c.json({ deleted: deleted ? 1 : 0 });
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
				thread: sourceThread,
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

		if (sourceThread.activityId === GENERAL_ACTIVITY_ID) {
			markCoachOnboarded(userId);
		}
		const forkThread = threadRepo.getById(userId, forkId);
		if (!forkThread) throw new Error("Compaction fork thread vanished");

		return {
			thread: forkThread,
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

	if (sourceThread.activityId === GENERAL_ACTIVITY_ID) {
		markCoachOnboarded(userId);
	}
	const forkThread = threadRepo.getById(userId, forkId);
	if (!forkThread) throw new Error("Fork thread vanished");

	return c.json({ thread: forkThread });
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
