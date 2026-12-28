/** A chat run whose reply has not been stored yet. */
export interface ThreadRun {
	streamId: string;
	userId: string;
	threadId: string;
	/** The athlete's message this run answers. */
	questionId: string | undefined;
	/** The run was told to end; it must not start if it has not already. */
	stopped: boolean;
	/** Its reply no longer has a place in the thread and must not be stored. */
	discarded: boolean;
	/** Messages deleted while the run was unsettled, its own reply included. */
	deletedMessageIds: Set<string>;
}

export type ThreadRuns = ReturnType<typeof createThreadRuns>;

/**
 * Tracks the chat runs that may still write to a thread. A run settles some
 * time after it is cancelled (a tool may still be executing), so history edits
 * have to be recorded on the run itself: otherwise a superseded run would put
 * its reply back into the history the athlete just cut.
 */
export function createThreadRuns(cancelStream: (streamId: string) => void) {
	const runs = new Set<ThreadRun>();

	function discard(run: ThreadRun): void {
		run.discarded = true;
		run.stopped = true;
		cancelStream(run.streamId);
	}

	return {
		/** Register a run before it starts. Supersedes a run answering the same message. */
		begin(
			streamId: string,
			userId: string,
			threadId: string,
			questionId: string | undefined,
		): ThreadRun {
			for (const run of runs) {
				if (
					run.threadId === threadId &&
					questionId !== undefined &&
					run.questionId === questionId
				) {
					discard(run);
				}
			}
			const run: ThreadRun = {
				streamId,
				userId,
				threadId,
				questionId,
				stopped: false,
				discarded: false,
				deletedMessageIds: new Set(),
			};
			runs.add(run);
			return run;
		},

		/** The athlete stopped the run; what it produced so far is still kept. */
		stop(userId: string, streamId: string): boolean {
			for (const run of runs) {
				if (run.streamId !== streamId || run.userId !== userId) continue;
				run.stopped = true;
				cancelStream(streamId);
				return true;
			}
			return false;
		},

		/** Cancel every run of the thread and drop its reply. */
		discardThread(threadId: string): void {
			for (const run of runs) {
				if (run.threadId === threadId) discard(run);
			}
		},

		/** Keep an unsettled run from storing a message the athlete deleted. */
		messageDeleted(threadId: string, messageId: string): void {
			for (const run of runs) {
				if (run.threadId === threadId) run.deletedMessageIds.add(messageId);
			}
		},

		/** The run is over. Returns whether its reply may be stored. */
		settle(run: ThreadRun, replyId: string | null): boolean {
			runs.delete(run);
			return (
				!run.discarded &&
				(replyId === null || !run.deletedMessageIds.has(replyId))
			);
		},
	};
}
