import { useEffect, useRef, useState, useCallback } from "react";
import { useParams, useNavigate } from "react-router-dom";
import type { UIMessage } from "@tanstack/ai-react";
import type { TrainerThread, UIToolCall } from "@fit-analyzer/shared";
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
	fetchThreads,
	fetchTrainerHistory,
	fetchUserSettings,
	forkThread,
	getCompactionStatus,
	importTrainerChat,
	renameThread,
	updateFavoriteModels,
	updateThreadModel,
} from "../lib/api";
import {
	clearActiveTrainerStream,
	clearTrainerDraft,
	loadTrainerDraft,
	saveActiveTrainerStream,
} from "../lib/trainerStreamState";
import { ThreadSidebar } from "./trainer/ThreadSidebar";
import { TrainerChat } from "./trainer/TrainerChat";
import { CoachOnboarding } from "./trainer/CoachOnboarding";
import { toUIMessage, reconstructToolCalls } from "./trainer/trainerHelpers";

interface TrainerViewProps {
	initialMessage?: string;
	activityId: string;
	onBack: () => void;
}

function nextThreadName(threads: TrainerThread[]): string {
	let highest = threads.length;
	for (const thread of threads) {
		const match = /^Thread (\d+)$/.exec(thread.name);
		if (match) highest = Math.max(highest, Number(match[1]));
	}
	return `Thread ${highest + 1}`;
}

export function TrainerView({
	initialMessage = "",
	activityId,
	onBack,
}: TrainerViewProps) {
	const navigate = useNavigate();
	const params = useParams<{ threadId?: string }>();
	const urlThreadId = params.threadId ?? null;

	const [threads, setThreads] = useState<TrainerThread[]>([]);
	const [activeThreadId, setActiveThreadId] = useState<string | null>(
		urlThreadId,
	);
	const [initialMessages, setInitialMessages] = useState<UIMessage[] | null>(
		null,
	);
	const [initialToolCalls, setInitialToolCalls] = useState<UIToolCall[]>([]);
	const [chatKey, setChatKey] = useState(0);
	const [threadsLoading, setThreadsLoading] = useState(true);
	const [threadsOpen, setThreadsOpen] = useState(false);
	const [currentInitialInput, setCurrentInitialInput] =
		useState(initialMessage);
	const [defaultModel, setDefaultModel] = useState<string | null>(null);
	const [availableModels, setAvailableModels] = useState<ModelEntry[]>([
		...AVAILABLE_MODELS,
	]);
	const [favorites, setFavorites] = useState<string[]>([]);
	const [autoSend, setAutoSend] = useState(false);
	const [compactingThreadId, setCompactingThreadId] = useState<string | null>(
		null,
	);
	const compactionAbortRef = useRef<AbortController | null>(null);
	const threadsLoaded = useRef(false);
	const threadCache = useRef<
		Record<
			string,
			{
				messages: UIMessage[];
				nextCursor: string | null;
				hasMore: boolean;
				total: number;
				toolCalls?: UIToolCall[];
				stale?: boolean;
			}
		>
	>({});

	// Load threads for this activity and keep the active thread in sync with
	// the URL. Opening Coach without a thread id starts a fresh chat instead of
	// reopening the newest old thread.
	const loadThreads = useCallback(async () => {
		if (!threadsLoaded.current) setThreadsLoading(true);
		try {
			const list = await fetchThreads(activityId);
			threadsLoaded.current = true;
			setThreads(list);
			if (urlThreadId) {
				setActiveThreadId(urlThreadId);
				return;
			}
			if (list.length === 0) {
				setActiveThreadId(null);
				return;
			}
			const emptyThread = [...list]
				.reverse()
				.find((thread) => thread.messageCount === 0);
			if (emptyThread) {
				setActiveThreadId(emptyThread.id);
				navigate(`/trainer/${emptyThread.id}`, { replace: true });
				return;
			}
			const thread = await createThread(activityId, nextThreadName(list));
			threadCache.current[thread.id] = {
				messages: [],
				nextCursor: null,
				hasMore: false,
				total: 0,
				toolCalls: [],
				stale: false,
			};
			setThreads((prev) => [...prev, thread]);
			setInitialMessages([]);
			setInitialToolCalls([]);
			setActiveThreadId(thread.id);
			setChatKey((k) => k + 1);
			navigate(`/trainer/${thread.id}`, { replace: true });
		} catch {
			setThreads([]);
		} finally {
			setThreadsLoading(false);
		}
	}, [activityId, urlThreadId, navigate]);

	useEffect(() => {
		loadThreads();
	}, [loadThreads]);

	useEffect(() => {
		fetchUserSettings()
			.then((data) => {
				const id = data.coachModel?.coachModel;
				if (id) setDefaultModel(id);
				if (Array.isArray(data.favoriteModels)) {
					setFavorites(data.favoriteModels);
				}
			})
			.catch(() => {
				/* ignore */
			});
	}, []);

	useEffect(() => {
		fetchAvailableModels()
			.then((models) => setAvailableModels(models))
			.catch(() => {
				/* ignore */
			});
	}, []);

	// When active thread changes, load its messages (background refresh if cached)
	useEffect(() => {
		if (!activeThreadId) {
			setInitialMessages(null);
			return;
		}
		const cached = threadCache.current[activeThreadId];
		// If we already have a fresh cache for this thread, skip the refetch —
		// the optimistic `setInitialMessages` in `handleSelectThread` is enough.
		if (cached?.messages && !cached.stale) {
			return;
		}
		const abortController = new AbortController();
		fetchTrainerHistory(activeThreadId, abortController.signal, {
			limit: 20,
		})
			.then((h) => {
				if (abortController.signal.aborted) return;
				// The server knows whether a coach run is still going for this
				// thread; trust it over what this browser remembers from last time.
				if (h.activeStreamId) {
					saveActiveTrainerStream(activeThreadId, h.activeStreamId);
				} else {
					clearActiveTrainerStream(activeThreadId);
				}
				const draft = loadTrainerDraft(activeThreadId);
				const messages = draft ?? h.messages.map(toUIMessage);
				const toolCalls = reconstructToolCalls(h.messages);
				threadCache.current[activeThreadId] = {
					messages,
					nextCursor: h.nextCursor,
					hasMore: h.hasMore,
					total: h.total,
					toolCalls,
				};
				setInitialMessages(messages);
				setInitialToolCalls(toolCalls);
			})
			.catch(() => {
				if (abortController.signal.aborted) return;
				setInitialMessages([]);
			});
		return () => abortController.abort();
	}, [activeThreadId]);

	const handleSelectThread = useCallback(
		(id: string) => {
			if (id === activeThreadId) return;
			// Switching away from a thread may leave an orphaned active stream
			// in storage. Clear it so the new thread does not accidentally resume
			// a stream bound to the previous thread.
			if (activeThreadId) {
				clearActiveTrainerStream(activeThreadId);
				clearTrainerDraft(activeThreadId);
			}
			const cached = threadCache.current[id];
			if (cached?.messages) {
				setInitialMessages(cached.messages);
				setInitialToolCalls(cached.toolCalls ?? []);
			} else {
				setInitialMessages(null);
				setInitialToolCalls([]);
			}
			setActiveThreadId(id);
			setCurrentInitialInput("");
			navigate(`/trainer/${id}`, { replace: true });
		},
		[activeThreadId, navigate],
	);

	const activeThread = threads.find((t) => t.id === activeThreadId);

	const handleCreateThread = useCallback(async () => {
		if (activeThreadId) {
			clearActiveTrainerStream(activeThreadId);
			clearTrainerDraft(activeThreadId);
		}
		const thread = await createThread(activityId, nextThreadName(threads));
		threadCache.current[thread.id] = {
			messages: [],
			nextCursor: null,
			hasMore: false,
			total: 0,
			toolCalls: [],
			stale: false,
		};
		setThreads((prev) => [...prev, thread]);
		setInitialMessages([]);
		setInitialToolCalls([]);
		setActiveThreadId(thread.id);
		setCurrentInitialInput("");
		setAutoSend(false);
		setChatKey((k) => k + 1);
		navigate(`/trainer/${thread.id}`, { replace: true });
	}, [activeThreadId, activityId, threads, navigate]);

	const handleRenameThread = useCallback(
		async (threadId: string, name: string) => {
			await renameThread(threadId, name);
			setThreads((prev) =>
				prev.map((t) => (t.id === threadId ? { ...t, name } : t)),
			);
		},
		[],
	);

	const handleModelChange = useCallback(
		async (threadId: string, modelId: string) => {
			await updateThreadModel(threadId, modelId);
			setThreads((prev) =>
				prev.map((t) =>
					t.id === threadId ? { ...t, coachModel: modelId } : t,
				),
			);
		},
		[],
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
		async (threadId: string) => {
			await deleteThread(threadId);
			setThreads((prev) => {
				const next = prev.filter((t) => t.id !== threadId);
				if (activeThreadId === threadId) {
					const fallbackId = next.length > 0 ? next[next.length - 1].id : null;
					setActiveThreadId(fallbackId);
					navigate(fallbackId ? `/trainer/${fallbackId}` : "/trainer", {
						replace: true,
					});
				}
				return next;
			});
		},
		[activeThreadId, navigate],
	);

	const handleForkThread = useCallback(
		async (threadId: string) => {
			const newThread = await forkThread(threadId);
			setThreads((prev) => [...prev, newThread]);
			setActiveThreadId(newThread.id);
			navigate(`/trainer/${newThread.id}`, { replace: true });
		},
		[navigate],
	);

	const handleImported = useCallback(() => {
		if (!activeThreadId) return;
		setInitialMessages(null);
		fetchTrainerHistory(activeThreadId, undefined, { limit: 20 })
			.then((h) => {
				const draft = loadTrainerDraft(activeThreadId);
				const messages = draft ?? h.messages.map(toUIMessage);
				threadCache.current[activeThreadId] = {
					messages,
					nextCursor: h.nextCursor,
					hasMore: h.hasMore,
					total: h.total,
				};
				setInitialMessages(messages);
				setChatKey((k) => k + 1);
			})
			.catch(() => setInitialMessages([]));
	}, [activeThreadId]);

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
		async (threadId: string) => {
			if (compactingThreadId) return;
			setCompactingThreadId(threadId);
			compactionAbortRef.current?.abort();
			const abortController = new AbortController();
			compactionAbortRef.current = abortController;
			try {
				// Start polling the server-side status immediately so the UI reflects
				// the long-running LLM work even before the POST returns.
				const statusPromise = pollCompactionStatus(
					threadId,
					abortController.signal,
				);
				const result = await compactTrainerHistory(
					threadId,
					abortController.signal,
				);
				await statusPromise;
				if (result.compacted && result.thread) {
					setThreads((prev) => {
						const source = prev.find((t) => t.id === threadId);
						const next = [...prev, result.thread];
						if (source) {
							void loadThreads();
						}
						return next;
					});
					clearActiveTrainerStream(threadId);
					clearTrainerDraft(threadId);
					const messages = result.messages.map(toUIMessage);
					const toolCalls = reconstructToolCalls(result.messages);
					threadCache.current[result.thread.id] = {
						messages,
						nextCursor: null,
						hasMore: false,
						total: result.thread.messageCount ?? messages.length,
						toolCalls,
						stale: false,
					};
					setInitialMessages(messages);
					setInitialToolCalls(toolCalls);
					setActiveThreadId(result.thread.id);
					setChatKey((k) => k + 1);
					navigate(`/trainer/${result.thread.id}`, { replace: true });
				}
			} catch (err) {
				if (err instanceof Error && err.name === "AbortError") return;
				console.error("Failed to compact thread:", err);
			} finally {
				setCompactingThreadId(null);
				compactionAbortRef.current = null;
			}
		},
		[compactingThreadId, loadThreads, pollCompactionStatus, navigate],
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

	const handleOnboardingImport = useCallback(
		async (file: File) => {
			const { threadId: importedThreadId } = await importTrainerChat(file);
			const list = await fetchThreads(activityId);
			setThreads(list);
			setAutoSend(false);
			setCurrentInitialInput("");
			setActiveThreadId(importedThreadId);
			setChatKey((k) => k + 1);
			navigate(`/trainer/${importedThreadId}`, { replace: true });
		},
		[activityId, navigate],
	);

	// ── render ──────────────────────────────────────────────────────────────────

	const chatArea = (() => {
		if (threadsLoading) {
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

		if (activeThreadId === null) {
			return (
				<CoachOnboarding
					onComplete={async (prompt, coachModel) => {
						const thread = await createThread(
							activityId,
							GENERAL_THREAD_NAME,
							coachModel ?? undefined,
						);
						setThreads((prev) => [...prev, thread]);
						setActiveThreadId(thread.id);
						setCurrentInitialInput(prompt);
						setAutoSend(true);
						setChatKey((k) => k + 1);
						navigate(`/trainer/${thread.id}`, { replace: true });
					}}
					onImport={handleOnboardingImport}
					availableModels={availableModels}
					defaultModel={defaultModel}
					favorites={favorites}
					onToggleFavorite={handleToggleFavorite}
				/>
			);
		}

		if (initialMessages === null) {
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

		return (
			<TrainerChat
				key={`${activeThreadId}-${chatKey}`}
				threadId={activeThreadId}
				activityId={activityId}
				initialMessages={initialMessages}
				initialToolCalls={initialToolCalls}
				initialNextCursor={
					threadCache.current[activeThreadId]?.nextCursor ?? null
				}
				initialHasMore={threadCache.current[activeThreadId]?.hasMore ?? false}
				initialTotal={threadCache.current[activeThreadId]?.total ?? 0}
				initialInput={currentInitialInput}
				autoSend={autoSend}
				onBack={onBack}
				onOpenThreads={() => setThreadsOpen(true)}
				onImported={handleImported}
				threadModel={activeThread?.coachModel ?? null}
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
				threads={threads}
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
			{chatArea}
		</div>
	);
}
