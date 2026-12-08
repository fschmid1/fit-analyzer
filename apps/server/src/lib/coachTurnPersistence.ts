import type {
	TrainerAttachmentRef,
	TrainerMessage,
} from "@fit-analyzer/shared";
import type { ModelMessage, UIMessage } from "@tanstack/ai";
import { type MessageRepo, messageRepo } from "./messageRepo.js";
import type { LoopAccumulator, LoopOutcome } from "./trainerLoopAccumulator.js";

/**
 * The athlete's turn a coach run answers: the last user message of the
 * history the client sent, with its attachment refs. Null when the history
 * ends without one (a regenerate, for instance) — nothing new to store then.
 */
export function userTurnFromUiMessages(
	messages: Array<UIMessage | ModelMessage>,
): TrainerMessage | null {
	for (let i = messages.length - 1; i >= 0; i--) {
		const msg = messages[i];
		if (msg.role !== "user" || !("parts" in msg)) continue;

		let content = "";
		const attachments: TrainerAttachmentRef[] = [];
		for (const part of msg.parts) {
			if (part.type === "text") {
				content += part.content;
			} else if (part.type === "image") {
				const ref = (
					part as { metadata?: { attachment?: TrainerAttachmentRef } }
				).metadata?.attachment;
				if (ref) attachments.push(ref);
			}
		}
		if (!content && attachments.length === 0) return null;

		return {
			id: msg.id,
			role: "user",
			content,
			createdAt: msg.createdAt?.toISOString() ?? new Date().toISOString(),
			...(attachments.length > 0 ? { attachments } : {}),
		};
	}
	return null;
}

/**
 * Bind the reply-persistence helper to a message repository. Production uses
 * the shared `messageRepo` singleton (see `persistCoachReply` below); tests
 * pass an in-memory one so they never touch disk.
 */
export function createCoachTurnPersistence(repo: MessageRepo) {
	/**
	 * Store the coach's reply once its run settles. A reply that was cut short is
	 * stored as far as it got — what the athlete watched is what the thread
	 * keeps — but a run that produced nothing leaves no trace, so the question
	 * still reads as unanswered and can be retried.
	 */
	function persistCoachReply(
		threadId: string,
		userTurn: TrainerMessage | null,
		result: LoopAccumulator,
		outcome: LoopOutcome,
	): void {
		if (!result.text.trim() && result.toolCalls.length === 0) return;

		const now = Date.now();
		// The reply must sort after the turn it answers even on a fast model.
		const createdAt = new Date(
			userTurn ? Math.max(now, Date.parse(userTurn.createdAt) + 1) : now,
		).toISOString();

		repo.appendIfAbsent(threadId, [
			{
				id: result.messageId ?? crypto.randomUUID(),
				role: "assistant",
				content: outcome.type === "finished" ? result.text.trim() : result.text,
				createdAt,
				...(result.toolCalls.length > 0 ? { toolCalls: result.toolCalls } : {}),
			},
		]);
	}

	return { persistCoachReply };
}

export const { persistCoachReply } = createCoachTurnPersistence(messageRepo);
