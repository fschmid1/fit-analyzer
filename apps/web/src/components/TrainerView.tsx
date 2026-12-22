import { useEffect, useRef, useState, useCallback } from "react";
import { useParams, useNavigate, useSearchParams } from "react-router-dom";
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
	fetchCheckin,
	fetchThreads,
	fetchTrainerHistory,
	fetchUserSettings,
	forkThread,
	getCompactionStatus,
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
import { buildCheckinPrefillPrompt } from "../lib/checkinPrefill";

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
	const [initialSearchParams] = useSearchParams();
	const fromCheckinIdRef = useRef<string | null>(
		initialSearchParams.get("fromCheckin"),
	);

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
	const [coachOnboarded, setCoachOnboarded] = useState<boolean | null>(null);
	const [autoSend, setAutoSend] = useState(false);
	const [prefillReady, setPrefillReady] = useState(!fromCheckinIdRef.current);
	const [compactingThreadId, setCompactingThreadId] = useState<string | null>(
		null,
	);
	const compactionAbortRef = useRef<AbortController | null>(null);
	const threadsLoaded = useRef(false);
	const settingsPromiseRef = useRef<Promise<boolean> | null>(null);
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

	const loadSettings = useCallback(() => {
		if (!settingsPromiseRef.current) {
			settingsPromiseRef.current = fetchUserSettings()
				.then((data) => {
					const id = data.coachModel?.coachModel;
					if (id) setDefaultModel(id);
					if (Array.isArray(data.favoriteModels)) {
						setFavorites(data.favoriteModels);
					}
					const onboarded = data.coachOnboarded === true;
					setCoachOnboarded(onboarded);
					return onboarded;
				})
				.catch(() => {
					// If settings cannot be read, prefer a fresh chat over showing the
					// one-time setup screen again.
					setCoachOnboarded(true);
					return true;
				});
		}
		return settingsPromiseRef.current;
	}, []);

	const markOnboardedLocally = useCallback(() => {
		setCoachOnboarded(true);
		settingsPromiseRef.current = Promise.resolve(true);
	}, []);

	// Load threads for this activity and keep the active thread in sync with
	// the URL. Opening Coach without a thread id starts a fresh chat instead of
	// reopening the newest old thread. The setup screen is only shown when the
	// athlete has never completed it; threads are throwaway and expire.
	const loadThreads = useCallback(async () => {
		if (!threadsLoaded.current) setThreadsLoading(true);
		try {
			const [list, onboarded] = await Promise.all([
				fetchThreads(activityId),
				loadSettings(),
			]);
			threadsLoaded.current = true;
			setThreads(list);
			if (urlThreadId) {
				setActiveThreadId(urlThreadId);
				return;
			}
			if (list.length === 0 && !onboarded && !fromCheckinIdRef.current) {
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
			markOnboardedLocally();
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
	}, [activityId, urlThreadId, navigate, loadSettings, markOnboardedLocally]);

	useEffect(() => {
		loadThreads();
	}, [loadThreads]);

	// "Discuss with coach" carries ?fromCheckin=<id>. Capture it before the
	// thread navigation replaces the URL, fetch the check-in, and prefill the
	// textarea — no coach run starts until the athlete sends.
	useEffect(() => {
		const checkinId = fromCheckinIdRef.current;
		if (!checkinId) {
			setPrefillReady(true);
			return;
		}
		let cancelled = false;
		fetchCheckin(checkinId)
			.then((checkin) => {
				if (cancelled) return;
				setCurrentInitialInput(buildCheckinPrefillPrompt(checkin));
				setAutoSend(false);
				setChatKey((k) => k + 1);
			})
			.catch(() => {
				/* leave the composer empty when the check-in cannot be loaded */
			})
			.finally(() => {
				if (!cancelled) setPrefillReady(true);
			});
		return () => {
			cancelled = true;
		};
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
		markOnboardedLocally();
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
	}, [activeThreadId, activityId, threads, navigate, markOnboardedLocally]);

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
					setCurrentInitialInput("");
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
			setCurrentInitialInput("");
			navigate(`/trainer/${newThread.id}`, { replace: true });
		},
		[navigate],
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

	// ── render ──────────────────────────────────────────────────────────────────

	const chatArea = (() => {
		if (
			threadsLoading ||
			(activeThreadId === null && coachOnboarded !== false)
		) {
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
						markOnboardedLocally();
						setThreads((prev) => [...prev, thread]);
						setActiveThreadId(thread.id);
						setCurrentInitialInput(prompt);
						setAutoSend(true);
						setChatKey((k) => k + 1);
						navigate(`/trainer/${thread.id}`, { replace: true });
					}}
					availableModels={availableModels}
					defaultModel={defaultModel}
					favorites={favorites}
					onToggleFavorite={handleToggleFavorite}
				/>
			);
		}

		if (!prefillReady) {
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
