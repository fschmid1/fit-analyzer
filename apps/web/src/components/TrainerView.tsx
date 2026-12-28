import { useCallback, useEffect, useRef, useState } from "react";
import { useNavigate, useParams, useSearchParams } from "react-router-dom";
import type { TrainerChatHistory, TrainerThread } from "@fit-analyzer/shared";
import {
	AVAILABLE_MODELS,
	GENERAL_THREAD_NAME,
	type ModelEntry,
} from "@fit-analyzer/shared";
import {
	compactTrainerHistory,
	createThread,
	deleteThread,
	exportTrainerThread,
	fetchAvailableModels,
	fetchCheckin,
	fetchThreads,
	fetchTrainerHistory,
	fetchUserSettings,
	forkThread,
	getCompactionStatus,
	renameThread,
	ThreadNotFoundError,
	updateFavoriteModels,
	updateThreadModel,
} from "../lib/api";
import { buildCheckinPrefillPrompt } from "../lib/checkinPrefill";
import { ThreadSidebar } from "./trainer/ThreadSidebar";
import { TrainerChat } from "./trainer/TrainerChat";
import { CoachOnboarding } from "./trainer/CoachOnboarding";

interface TrainerViewProps {
	activityId: string;
}

function nextThreadName(threads: TrainerThread[]): string {
	let highest = threads.length;
	for (const thread of threads) {
		const match = /^Thread (\d+)$/.exec(thread.name);
		if (match) highest = Math.max(highest, Number(match[1]));
	}
	return `Thread ${highest + 1}`;
}

function errorMessage(err: unknown): string {
	return err instanceof Error ? err.message : "Something went wrong";
}

function LoadingChat() {
	return (
		<div className="flex-1 flex items-center justify-center">
			<span className="flex gap-1.5">
				<span className="w-2 h-2 rounded-full bg-[#6aa6ff] animate-bounce [animation-delay:0ms]" />
				<span className="w-2 h-2 rounded-full bg-[#6aa6ff] animate-bounce [animation-delay:150ms]" />
				<span className="w-2 h-2 rounded-full bg-[#6aa6ff] animate-bounce [animation-delay:300ms]" />
			</span>
		</div>
	);
}

export function TrainerView({ activityId }: TrainerViewProps) {
	const navigate = useNavigate();
	// The URL alone decides which thread is open.
	const activeThreadId = useParams<{ threadId?: string }>().threadId ?? null;
	const activeThreadIdRef = useRef(activeThreadId);
	activeThreadIdRef.current = activeThreadId;

	/** Null until the list has been loaded once. */
	const [threads, setThreads] = useState<TrainerThread[] | null>(null);
	/** The open thread as last read from the server; null while loading. */
	const [history, setHistory] = useState<TrainerChatHistory | null>(null);
	// A thread that belongs to a ride is not in the coach's list, so it is
	// listed for as long as it is open.
	const openThreadInfo =
		history && history.threadId === activeThreadId ? history.thread : null;
	const shownThreads =
		openThreadInfo && !threads?.some((t) => t.id === openThreadInfo.id)
			? [...(threads ?? []), openThreadInfo]
			: (threads ?? []);
	const [loadError, setLoadError] = useState<string | null>(null);
	const [loadAttempt, setLoadAttempt] = useState(0);
	const [actionError, setActionError] = useState<string | null>(null);
	const [threadsOpen, setThreadsOpen] = useState(false);
	/** The onboarding answers, until the chat of their thread has sent them. */
	const [pendingPrompt, setPendingPrompt] = useState<{
		threadId: string;
		text: string;
	} | null>(null);
	/** A check-in to discuss: put into the composer of its thread, never sent. */
	const [prefill, setPrefill] = useState<{
		threadId: string;
		text: string;
	} | null>(null);
	// "Discuss with coach" links to ?fromCheckin=<id>; opening a thread
	// replaces that URL, so the id is kept here until it has been used.
	const [searchParams] = useSearchParams();
	const fromCheckinRef = useRef(searchParams.get("fromCheckin"));
	/** Whether the one-time setup is done; null until settings are read. */
	const [onboarded, setOnboarded] = useState<boolean | null>(null);
	const settingsRef = useRef<Promise<boolean> | null>(null);
	const [defaultModel, setDefaultModel] = useState<string | null>(null);
	const [availableModels, setAvailableModels] = useState<ModelEntry[]>([
		...AVAILABLE_MODELS,
	]);
	const [favorites, setFavorites] = useState<string[]>([]);
	const [compactingThreadId, setCompactingThreadId] = useState<string | null>(
		null,
	);

	// Requests outlive the page; their results must not navigate back to it.
	const mountedRef = useRef(true);
	useEffect(() => {
		mountedRef.current = true;
		return () => {
			mountedRef.current = false;
		};
	}, []);

	const openThread = useCallback(
		(threadId: string | null) => {
			if (!mountedRef.current) return;
			navigate(threadId ? `/trainer/${threadId}` : "/trainer", {
				replace: true,
			});
		},
		[navigate],
	);

	const runAction = useCallback(async (action: () => Promise<void>) => {
		setActionError(null);
		try {
			await action();
		} catch (err) {
			setActionError(errorMessage(err));
		}
	}, []);

	/** Reads the settings once; resolves to whether setup is done. */
	const loadSettings = useCallback(() => {
		settingsRef.current ??= fetchUserSettings()
			.then((data) => {
				const id = data.coachModel?.coachModel;
				if (id) setDefaultModel(id);
				if (Array.isArray(data.favoriteModels)) {
					setFavorites(data.favoriteModels);
				}
				return data.coachOnboarded === true;
			})
			// Without settings, a fresh chat beats showing the setup again.
			.catch(() => true)
			.then((done) => {
				setOnboarded(done);
				return done;
			});
		return settingsRef.current;
	}, []);

	// The server records this when a thread is created.
	const markOnboarded = useCallback(() => {
		setOnboarded(true);
		settingsRef.current = Promise.resolve(true);
	}, []);

	// Load the thread list. Opening Coach without a thread id starts a fresh
	// chat instead of reopening the newest old thread. The setup screen is only
	// for athletes who never completed it; threads are throwaway and expire.
	// biome-ignore lint/correctness/useExhaustiveDependencies: loadAttempt re-runs the load after an error
	useEffect(() => {
		let cancelled = false;
		const load = async () => {
			const [list, setupDone] = await Promise.all([
				fetchThreads(activityId),
				loadSettings(),
			]);
			if (cancelled) return;
			setThreads(list);
			if (activeThreadId) return;
			const checkinId = fromCheckinRef.current;
			if (list.length === 0 && !setupDone && !checkinId) return;

			// An unreadable check-in just leaves the composer empty.
			const checkin = checkinId
				? await fetchCheckin(checkinId).catch(() => null)
				: null;
			if (cancelled) return;
			let thread = list.findLast((t) => t.messageCount === 0);
			if (!thread) {
				thread = await createThread(activityId, nextThreadName(list));
				if (cancelled) return;
				markOnboarded();
				setThreads([...list, thread]);
			}
			fromCheckinRef.current = null;
			if (checkin) {
				setPrefill({
					threadId: thread.id,
					text: buildCheckinPrefillPrompt(checkin),
				});
			}
			openThread(thread.id);
		};
		load().catch((err: unknown) => {
			if (cancelled) return;
			if (activeThreadId) {
				// The open thread is still usable without the list.
				setThreads((prev) => prev ?? []);
				setActionError(errorMessage(err));
			} else {
				setLoadError(errorMessage(err));
			}
		});
		return () => {
			cancelled = true;
		};
	}, [
		activityId,
		activeThreadId,
		openThread,
		loadSettings,
		markOnboarded,
		loadAttempt,
	]);

	useEffect(() => {
		fetchAvailableModels()
			.then((models) => setAvailableModels(models))
			.catch(() => {
				/* ignore */
			});
	}, []);

	// The server owns the history, so it is read again every time a thread is
	// opened, and the chat is not mounted until it is there.
	// biome-ignore lint/correctness/useExhaustiveDependencies: loadAttempt re-runs the load after an error
	useEffect(() => {
		setHistory(null);
		setLoadError(null);
		if (!activeThreadId) return;
		// Used up once another thread is opened.
		setPrefill((p) => (p?.threadId === activeThreadId ? p : null));
		const abortController = new AbortController();
		fetchTrainerHistory(activeThreadId, abortController.signal, { limit: 20 })
			.then((loaded) => {
				if (!abortController.signal.aborted) setHistory(loaded);
			})
			.catch((err: unknown) => {
				if (abortController.signal.aborted) return;
				// Coach threads expire, so an old link starts a fresh chat.
				if (err instanceof ThreadNotFoundError) openThread(null);
				else setLoadError(errorMessage(err));
			});
		return () => abortController.abort();
	}, [activeThreadId, openThread, loadAttempt]);

	const handleSelectThread = useCallback(
		(id: string) => {
			if (id !== activeThreadIdRef.current) openThread(id);
		},
		[openThread],
	);

	const handleCreateThread = useCallback(
		() =>
			runAction(async () => {
				const thread = await createThread(
					activityId,
					nextThreadName(threads ?? []),
				);
				markOnboarded();
				setThreads((prev) => [...(prev ?? []), thread]);
				openThread(thread.id);
			}),
		[activityId, threads, openThread, markOnboarded, runAction],
	);

	const patchThread = useCallback(
		(threadId: string, patch: Partial<TrainerThread>) => {
			setThreads(
				(prev) =>
					prev?.map((t) => (t.id === threadId ? { ...t, ...patch } : t)) ??
					null,
			);
			setHistory((prev) =>
				prev?.threadId === threadId
					? { ...prev, thread: { ...prev.thread, ...patch } }
					: prev,
			);
		},
		[],
	);

	const handleRenameThread = useCallback(
		(threadId: string, name: string) =>
			runAction(async () => {
				await renameThread(threadId, name);
				patchThread(threadId, { name });
			}),
		[runAction, patchThread],
	);

	const handleModelChange = useCallback(
		(threadId: string, modelId: string) =>
			runAction(async () => {
				await updateThreadModel(threadId, modelId);
				patchThread(threadId, { coachModel: modelId });
			}),
		[runAction, patchThread],
	);

	const handleToggleFavorite = useCallback((modelId: string) => {
		setFavorites((prev) => {
			const next = prev.includes(modelId)
				? prev.filter((id) => id !== modelId)
				: [...prev, modelId];
			updateFavoriteModels(next).catch(() => {
				/* ignore */
			});
			return next;
		});
	}, []);

	const handleDeleteThread = useCallback(
		(threadId: string) =>
			runAction(async () => {
				await deleteThread(threadId);
				const remaining = (threads ?? []).filter((t) => t.id !== threadId);
				setThreads((prev) => prev?.filter((t) => t.id !== threadId) ?? null);
				if (activeThreadIdRef.current === threadId) {
					openThread(remaining.at(-1)?.id ?? null);
				}
			}),
		[threads, openThread, runAction],
	);

	const handleForkThread = useCallback(
		(threadId: string) =>
			runAction(async () => {
				const thread = await forkThread(threadId);
				setThreads((prev) => [...(prev ?? []), thread]);
				openThread(thread.id);
			}),
		[openThread, runAction],
	);

	const pollCompactionStatus = useCallback(
		async (threadId: string, signal: AbortSignal) => {
			while (!signal.aborted) {
				try {
					const { running } = await getCompactionStatus(threadId);
					if (!running) {
						// The server finished but the POST may still be in flight; keep
						// the spinner active a bit longer so we don't flicker off early.
						await new Promise((resolve) => setTimeout(resolve, 500));
						break;
					}
					await new Promise((resolve) => setTimeout(resolve, 1_000));
				} catch {
					await new Promise((resolve) => setTimeout(resolve, 1_000));
				}
			}
		},
		[],
	);

	const handleCompactThread = useCallback(
		(threadId: string) =>
			runAction(async () => {
				if (compactingThreadId) return;
				setCompactingThreadId(threadId);
				const openedThreadId = activeThreadIdRef.current;
				const abortController = new AbortController();
				try {
					// Start polling the server-side status immediately so the UI
					// reflects the long-running LLM work even before the POST returns.
					const statusPromise = pollCompactionStatus(
						threadId,
						abortController.signal,
					);
					const { compacted, thread } = await compactTrainerHistory(threadId);
					await statusPromise;
					if (!compacted) return;
					setThreads((prev) => [...(prev ?? []), thread]);
					// Leave the athlete alone who has moved on in the meantime.
					if (activeThreadIdRef.current === openedThreadId) {
						openThread(thread.id);
					}
				} finally {
					abortController.abort();
					setCompactingThreadId(null);
				}
			}),
		[compactingThreadId, pollCompactionStatus, openThread, runAction],
	);

	const handleExportThread = useCallback(async (threadId: string) => {
		const { filename, markdown } = await exportTrainerThread(threadId);
		const blob = new Blob([markdown], { type: "text/markdown;charset=utf-8" });
		const url = URL.createObjectURL(blob);
		const a = document.createElement("a");
		a.href = url;
		a.download = filename;
		a.rel = "noopener";
		document.body.appendChild(a);
		a.click();
		a.remove();
		URL.revokeObjectURL(url);
	}, []);

	const handleOnboardingComplete = useCallback(
		(prompt: string, coachModel: string | null) =>
			runAction(async () => {
				const thread = await createThread(
					activityId,
					GENERAL_THREAD_NAME,
					coachModel ?? undefined,
				);
				markOnboarded();
				setThreads((prev) => [...(prev ?? []), thread]);
				setPendingPrompt({ threadId: thread.id, text: prompt });
				openThread(thread.id);
			}),
		[activityId, openThread, markOnboarded, runAction],
	);

	const handleAutoSent = useCallback(() => setPendingPrompt(null), []);

	// ── render ──────────────────────────────────────────────────────────────────

	const chatArea = (() => {
		if (loadError) {
			return (
				<div className="flex-1 flex flex-col items-center justify-center gap-3 px-6 text-center">
					<p className="text-sm text-rose-400">{loadError}</p>
					<button
						type="button"
						onClick={() => {
							setLoadError(null);
							setLoadAttempt((n) => n + 1);
						}}
						className="px-3 py-1.5 text-xs text-[#b6d2ff] bg-[#6aa6ff]/10 hover:bg-[#6aa6ff]/20 border border-[#6aa6ff]/20 rounded-lg transition-colors cursor-pointer"
					>
						Try again
					</button>
				</div>
			);
		}

		if (
			activeThreadId === null &&
			threads?.length === 0 &&
			onboarded === false &&
			!fromCheckinRef.current
		) {
			return (
				<CoachOnboarding
					onComplete={handleOnboardingComplete}
					availableModels={availableModels}
					defaultModel={defaultModel}
					favorites={favorites}
					onToggleFavorite={handleToggleFavorite}
				/>
			);
		}

		if (
			activeThreadId === null ||
			threads === null ||
			history?.threadId !== activeThreadId
		) {
			return <LoadingChat />;
		}

		return (
			<TrainerChat
				key={activeThreadId}
				threadId={activeThreadId}
				activityId={activityId}
				history={history}
				autoSendPrompt={
					pendingPrompt?.threadId === activeThreadId ? pendingPrompt.text : null
				}
				onAutoSent={handleAutoSent}
				initialInput={prefill?.threadId === activeThreadId ? prefill.text : ""}
				onOpenThreads={() => setThreadsOpen(true)}
				threadModel={
					shownThreads.find((t) => t.id === activeThreadId)?.coachModel ?? null
				}
				defaultModel={defaultModel}
				availableModels={availableModels}
				onModelChange={(modelId) => handleModelChange(activeThreadId, modelId)}
				favorites={favorites}
				onToggleFavorite={handleToggleFavorite}
			/>
		);
	})();

	return (
		<div className="flex-1 min-h-0 min-w-0 flex flex-col overflow-hidden md:flex-row">
			<ThreadSidebar
				threads={shownThreads}
				activeThreadId={activeThreadId}
				onSelect={handleSelectThread}
				onCreate={handleCreateThread}
				onRename={handleRenameThread}
				onDelete={handleDeleteThread}
				onFork={handleForkThread}
				onCompact={handleCompactThread}
				compactingThreadId={compactingThreadId}
				onExport={handleExportThread}
				open={threadsOpen}
				onClose={() => setThreadsOpen(false)}
			/>
			{threadsOpen && (
				<button
					type="button"
					aria-label="Close threads"
					onClick={() => setThreadsOpen(false)}
					className="fixed inset-0 z-50 bg-black/50 md:hidden"
				/>
			)}
			<div className="flex-1 min-h-0 min-w-0 flex flex-col">
				{actionError && (
					<div
						role="alert"
						className="flex items-center justify-between gap-3 px-3 py-2 text-xs text-rose-400 bg-rose-500/10 border-b border-rose-500/20 shrink-0 sm:px-6"
					>
						<span className="min-w-0 [overflow-wrap:anywhere]">
							{actionError}
						</span>
						<button
							type="button"
							onClick={() => setActionError(null)}
							className="shrink-0 px-2 py-1 rounded-lg hover:bg-rose-500/20 transition-colors cursor-pointer"
						>
							Dismiss
						</button>
					</div>
				)}
				{chatArea}
			</div>
		</div>
	);
}
