import type { ModelMessage } from "@tanstack/ai";
import type { PlanSyncResult, UIToolCall } from "@fit-analyzer/shared";
import { coachRunDeadline } from "./coachRunDeadline.js";
import { getCoachModelSettings } from "./coachSettings.js";
import { getProviderConfig } from "./providerConfig.js";
import { getToolDefinitions } from "./tools/registry.js";
import { createTrainerToolLoop } from "./trainerToolLoop.js";
import {
	accumulateChunk,
	createLoopAccumulator,
} from "./trainerLoopAccumulator.js";
import { hasPlanTarget } from "./planGuidance.js";
import { buildCoachSystemPrompt } from "./coachSystemPrompt.js";
import { mondayOf, planWeekFor } from "@fit-analyzer/shared";
import { planRefreshLogRepo } from "./planRefreshLogRepo.js";
import { trainingNotesRepo } from "./trainingNotesRepo.js";
import { todayInTrainingTimezone } from "./trainingToday.js";

/**
 * The unattended Plan refresh run (ADR-0003, amended by ADR-0009): drive the
 * trainer tool loop directly — no SSE, no client — to regenerate the forward
 * plan and Plan-sync it. It reads Training state, never a chat thread, uses the
 * athlete's global coach model (no thread override), and writes its summary
 * and Plan sync tool card to the Refresh log, plus the opening narrative for
 * the upcoming Plan week.
 */

const REFRESH_INSTRUCTION_HEADER = "Weekly plan refresh (scheduled).";
const SYNC_PLAN_TOOL = "sync_training_plan";

export interface PlanRefreshRunResult {
	ok: boolean;
	weekKey: string;
	/** Refresh log entry id persisted on success. */
	logId: string | null;
	/** Workouts created or updated by the sync (0 means the plan was unchanged). */
	scheduledCount: number;
	error: string | null;
}

function syncDisplay(tc: UIToolCall): PlanSyncResult | null {
	if (tc.name !== SYNC_PLAN_TOOL || !tc.result) return null;
	return tc.result.display as PlanSyncResult | null;
}

/** A Plan refresh outcome derived purely from the tool calls and reply text. */
export type RefreshOutcome =
	| { ok: true; scheduledCount: number }
	| { ok: false; error: string };

/**
 * Decide whether a Plan refresh succeeded, from the accumulated tool calls and
 * assistant text — no I/O, so the caller can persist only on success and tests
 * can pin the semantics.
 *
 * A refresh succeeds only when it actually wrote to the plan: the coach must
 * have called sync_training_plan, the call must not have errored, and the
 * sync's per-target `errors` (which the handler swallows into the display) must
 * be empty. An unchanged plan is still a success — it is an idempotent no-op
 * write, and `scheduledCount === 0` lets the caller stay silent.
 */
export function evaluateRefreshOutcome(
	toolCalls: UIToolCall[],
	text: string,
): RefreshOutcome {
	const syncError = toolCalls.find(
		(t) => t.name === SYNC_PLAN_TOOL && t.status === "error",
	);
	if (syncError) {
		return {
			ok: false,
			error: syncError.result?.error ?? "Plan sync failed",
		};
	}

	if (!toolCalls.some((t) => t.name === SYNC_PLAN_TOOL)) {
		return { ok: false, error: "Plan refresh did not write to the plan" };
	}

	let scheduledCount = 0;
	const errors: string[] = [];
	for (const tc of toolCalls) {
		const display = syncDisplay(tc);
		if (!display) continue;
		// One plan, fanned out: count the primary target's writes once.
		const primary =
			display.targets.find((t) => t.target === display.primary) ??
			display.targets[0];
		if (primary) {
			scheduledCount +=
				(primary.created?.length ?? 0) + (primary.updated?.length ?? 0);
		}
		for (const t of display.targets) {
			errors.push(...(t.errors ?? []).map((e) => `${t.target}: ${e}`));
		}
	}
	if (errors.length > 0) {
		return { ok: false, error: `Plan sync failed: ${errors.join(" | ")}` };
	}

	if (!text.trim()) {
		return { ok: false, error: "Plan refresh produced no message" };
	}

	return { ok: true, scheduledCount };
}

/**
 * Run one Plan refresh for `weekKey`. Never throws: failures are surfaced in
 * the result so the caller can update the Refresh watermark and notify.
 */
export async function runPlanRefresh(
	userId: string,
	weekKey: string,
	weekStart: string,
	now = new Date(),
): Promise<PlanRefreshRunResult> {
	const fail = (error: string): PlanRefreshRunResult => ({
		ok: false,
		weekKey,
		logId: null,
		scheduledCount: 0,
		error,
	});

	try {
		// ADR-0009: the refresh always uses the athlete's global coach model —
		// there is no thread to carry an override.
		const model = (await getCoachModelSettings(userId)).coachModel;
		const providerConfig = await getProviderConfig(model);

		if (!providerConfig.apiKey) {
			return fail(`${providerConfig.apiKeyEnvName} is not configured`);
		}

		if (!hasPlanTarget(userId)) {
			return fail("No plan target is connected");
		}

		const systemPrompt = await buildCoachSystemPrompt(userId);

		const week = planWeekFor(weekStart);

		const messages: ModelMessage[] = [
			{
				role: "user",
				content: [
					REFRESH_INSTRUCTION_HEADER,
					`It is time for the weekly plan refresh. Make the upcoming Plan week (${week.start} to ${week.end}) fully populated in the athlete's plan.`,
					"Review the athlete's Training state, recent activities, and health; revise workouts only where warranted, and keep the rest of the forward plan as it is.",
					"Then ALWAYS call sync_training_plan with the COMPLETE forward plan — an unchanged plan is a valid, idempotent outcome.",
					"Finish with a summary message for the athlete in your reply shape: what the week ahead holds and anything they should know.",
				].join(" "),
			},
		];

		const accumulated = createLoopAccumulator();

		const stream = createTrainerToolLoop({
			baseUrl: providerConfig.baseUrl,
			apiKey: providerConfig.apiKey,
			model,
			systemPrompt,
			messages,
			provider: providerConfig.provider,
			includeReasoning: false,
			userId,
			tools: getToolDefinitions(),
			abortSignal: coachRunDeadline(),
		});

		for await (const chunk of stream) {
			accumulateChunk(accumulated, chunk);
			if (chunk.type === "RUN_ERROR") {
				return fail(chunk.error?.message ?? "Plan refresh model error");
			}
		}

		const { text: fullText, toolCalls } = accumulated;

		const outcome = evaluateRefreshOutcome(toolCalls, fullText);
		if (!outcome.ok) return fail(outcome.error);

		const summary = fullText.trim();
		// ADR-0009: the Refresh log holds the coach's summary and its Plan sync
		// card only — intermediate lookups (health, activities) are not surfaced.
		const syncToolCalls = toolCalls.filter((tc) => tc.name === SYNC_PLAN_TOOL);
		const entry = planRefreshLogRepo.upsert(userId, {
			weekKey,
			weekStart,
			summary,
			toolCalls: syncToolCalls,
		});
		// The refresh writes the opening narrative for the upcoming Plan week.
		// A mid-week refresh (on demand, or the scheduler catching up on the
		// current week) must not replace the coach's running narrative.
		const today = todayInTrainingTimezone(userId, now);
		if (weekKey > planWeekFor(mondayOf(today)).key) {
			trainingNotesRepo.upsertCoachNarrative(userId, weekKey, summary, today);
		}

		return {
			ok: true,
			weekKey,
			logId: entry.id,
			scheduledCount: outcome.scheduledCount,
			error: null,
		};
	} catch (err) {
		return fail(err instanceof Error ? err.message : String(err));
	}
}
