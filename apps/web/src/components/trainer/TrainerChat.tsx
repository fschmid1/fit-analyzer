import { useEffect, useRef, useState, useCallback } from "react";
import { useChat } from "@tanstack/ai-react";
import type { UIMessage } from "@tanstack/ai-react";
import type { StreamChunk, ContentPart } from "@tanstack/ai";
import type {
	ToolStreamChunk,
	UIToolCall,
	TrainerAttachmentRef,
	TrainerChatHistory,
} from "@fit-analyzer/shared";
import {
	ArrowDown,
	ArrowUp,
	Loader2,
	Menu,
	Paperclip,
	Send,
	Square,
} from "lucide-react";
import {
	AVAILABLE_MODELS,
	getCoachModelDisplayName,
	getModelProvider,
	isKnownTextOnlyModel,
	type ModelEntry,
} from "@fit-analyzer/shared";
import {
	deleteTrainerMessage,
	fetchTrainerHistory,
	trainerAttachmentUrl,
	truncateTrainerHistory,
	uploadTrainerAttachment,
} from "../../lib/api";
import {
	MAX_ATTACHMENTS_PER_MESSAGE,
	processAttachmentImage,
} from "../../lib/attachmentUpload";
import { createTrainerStreamConnection } from "../../lib/trainerStreamConnection";
import { ConfirmDialog } from "../ConfirmDialog";
import { ModelPicker } from "./ModelPicker";
import {
	PendingAttachmentStrip,
	type PendingAttachment,
} from "./PendingAttachmentStrip";
import { AttachmentLightbox } from "./AttachmentLightbox";
import {
	applyToolChunks,
	endedWithoutReply,
	findRetryQuestion,
	getContentSize,
	isToolChunk,
	toUIMessage,
} from "./trainerHelpers";
import { applyToolSideEffects } from "./toolSideEffects";
import { DotsLoader } from "./DotsLoader";
import { ChatMessageRow } from "./ChatMessageRow";

const PAGE_SIZE = 20;
const TOP_SENTINEL_THRESHOLD_PX = 200;
const FOLLOW_THRESHOLD_PX = 80;

interface TrainerChatProps {
	threadId: string;
	activityId: string;
	/** The newest page of the thread, as the server has it now. */
	history: TrainerChatHistory;
	/** Sent as the athlete's first message as soon as the chat is up. */
	autoSendPrompt: string | null;
	onAutoSent: () => void;
	/** Text waiting in the composer when the chat opens; never sent by itself. */
	initialInput: string;
	onOpenThreads: () => void;
	threadModel: string | null;
	defaultModel: string | null;
	availableModels: ModelEntry[];
	onModelChange: (modelId: string) => void;
	favorites: string[];
	onToggleFavorite: (modelId: string) => void;
}

function errorMessage(err: unknown): string {
	return err instanceof Error ? err.message : "Something went wrong";
}

export function TrainerChat({
	threadId,
	activityId,
	history,
	autoSendPrompt,
	onAutoSent,
	initialInput,
	onOpenThreads,
	threadModel,
	defaultModel,
	availableModels,
	onModelChange,
	favorites,
	onToggleFavorite,
}: TrainerChatProps) {
	const connectionRef = useRef<ReturnType<
		typeof createTrainerStreamConnection
	> | null>(null);
	if (connectionRef.current === null) {
		connectionRef.current = createTrainerStreamConnection(threadId);
	}
	const [initialMessages] = useState(() => history.messages.map(toUIMessage));
	// Results of the tool calls watched live; stored messages carry their own.
	const [toolCalls, setToolCalls] = useState<UIToolCall[]>([]);
	const handleChunk = useCallback((chunk: StreamChunk | ToolStreamChunk) => {
		if (isToolChunk(chunk)) {
			setToolCalls((prev) => applyToolChunks(prev, chunk));
			applyToolSideEffects(chunk);
		}
	}, []);
	const {
		messages,
		sendMessage,
		status,
		isLoading,
		stop,
		error,
		setMessages,
		reload,
	} = useChat({
		connection: connectionRef.current,
		initialMessages,
		onChunk: handleChunk as unknown as (chunk: StreamChunk) => void,
	});

	const isWaiting = isLoading && status === "submitted";
	const isStreaming = isLoading && status === "streaming";
	const hasNoReply = endedWithoutReply({ messages, status, isLoading });

	const inputRef = useRef(initialInput);
	const [hasInput, setHasInput] = useState(initialInput.trim() !== "");
	const imageInputRef = useRef<HTMLInputElement>(null);
	const bottomRef = useRef<HTMLDivElement>(null);
	const textareaRef = useRef<HTMLTextAreaElement>(null);
	const scrollRef = useRef<HTMLDivElement>(null);
	const [showScrollTop, setShowScrollTop] = useState(false);
	const [showScrollBottom, setShowScrollBottom] = useState(false);
	const [confirmDeleteMessageId, setConfirmDeleteMessageId] = useState<
		string | null
	>(null);
	const [actionError, setActionError] = useState<string | null>(null);
	const [pendingAttachments, setPendingAttachments] = useState<
		PendingAttachment[]
	>([]);
	const [lightbox, setLightbox] = useState<{
		refs: TrainerAttachmentRef[];
		index: number;
	} | null>(null);
	// `useChat`'s `setMessages` doesn't support the updater form, so we
	// track the latest messages in a ref for safe async merging.
	const messagesRef = useRef<UIMessage[]>(messages);
	messagesRef.current = messages;

	// Pagination state
	const [nextCursor, setNextCursor] = useState<string | null>(
		history.nextCursor,
	);
	const [hasMore, setHasMore] = useState(history.hasMore);
	const [totalServerMessages, setTotalServerMessages] = useState(history.total);
	const [loadingMore, setLoadingMore] = useState(false);
	const [loadMoreError, setLoadMoreError] = useState<string | null>(null);
	const loadingMoreRef = useRef(false);

	const activeModel =
		threadModel ??
		defaultModel ??
		availableModels[0]?.id ??
		AVAILABLE_MODELS[0].id;
	const coachModelName =
		availableModels.find((m) => m.id === activeModel)?.name ??
		getCoachModelDisplayName(activeModel);
	// Q13: chip only when the model is *known* text-only (static list). Ollama
	// and unknown models → undefined → no chip (fail open to silence).
	const attachmentsBlindToModel = isKnownTextOnlyModel(activeModel) === true;

	// A coach run belongs to the server, so one that was started earlier (in
	// this tab or any other) is still going. Watch it from its beginning; the
	// stored history already holds the question it answers.
	const openedRef = useRef(false);
	const { activeStreamId } = history;
	useEffect(() => {
		if (openedRef.current) return;
		openedRef.current = true;
		if (activeStreamId) {
			connectionRef.current?.attachNext(activeStreamId);
			void reload();
		} else if (autoSendPrompt) {
			onAutoSent();
			setTotalServerMessages((n) => n + 2);
			void sendMessage(autoSendPrompt);
		}
	}, [activeStreamId, autoSendPrompt, onAutoSent, reload, sendMessage]);

	const pendingAttachmentsRef = useRef(pendingAttachments);
	pendingAttachmentsRef.current = pendingAttachments;

	// Revoke any pending attachment preview URLs on unmount.
	useEffect(
		() => () => {
			for (const p of pendingAttachmentsRef.current)
				URL.revokeObjectURL(p.previewUrl);
		},
		[],
	);

	const scrollRafRef = useRef<number>(0);
	// Whether the athlete was at the bottom before the latest content arrived.
	const isAtBottomRef = useRef(true);
	const updateScrollButtons = useCallback(() => {
		const el = scrollRef.current;
		if (!el) return;
		isAtBottomRef.current =
			el.scrollHeight - el.scrollTop - el.clientHeight < FOLLOW_THRESHOLD_PX;
		if (scrollRafRef.current) return;
		scrollRafRef.current = requestAnimationFrame(() => {
			scrollRafRef.current = 0;
			setShowScrollTop(el.scrollTop > 50);
			setShowScrollBottom(
				el.scrollTop < el.scrollHeight - el.clientHeight - 50,
			);
		});
	}, []);

	const scrollToTop = useCallback(
		() => scrollRef.current?.scrollTo({ top: 0, behavior: "smooth" }),
		[],
	);
	const scrollToBottom = useCallback(
		() => bottomRef.current?.scrollIntoView({ behavior: "smooth" }),
		[],
	);

	useEffect(() => {
		updateScrollButtons();
	}, [updateScrollButtons]);

	const isFirstRender = useRef(true);
	const prevLastMessageId = useRef<string | undefined>(undefined);
	const lastMessageId = messages[messages.length - 1]?.id;
	const lastMessageSize = getContentSize(messages[messages.length - 1]);
	// biome-ignore lint/correctness/useExhaustiveDependencies: lastMessageSize is intentionally included to re-trigger scroll during streaming updates to the same message id
	useEffect(() => {
		if (lastMessageId === undefined) {
			isFirstRender.current = false;
			return;
		}

		const behavior = isFirstRender.current ? "instant" : "auto";

		if (isFirstRender.current) {
			isFirstRender.current = false;
			prevLastMessageId.current = lastMessageId;
			bottomRef.current?.scrollIntoView({ behavior });
			setTimeout(updateScrollButtons, 60);
			return;
		}

		if (lastMessageId !== prevLastMessageId.current) {
			// New message added
			prevLastMessageId.current = lastMessageId;
			bottomRef.current?.scrollIntoView({ behavior });
			setTimeout(updateScrollButtons, 60);
			return;
		}

		// Same message, text changed (streaming)
		if (isAtBottomRef.current || status === "submitted") {
			bottomRef.current?.scrollIntoView({ behavior });
		}
		setTimeout(updateScrollButtons, 60);
	}, [lastMessageId, lastMessageSize, updateScrollButtons, status]);

	// Infinite scroll: load older pages when sentinel is near the top.
	const loadOlderMessages = useCallback(async () => {
		if (loadingMoreRef.current) return;
		if (!hasMore || !nextCursor) return;
		const scroller = scrollRef.current;
		if (!scroller) return;
		loadingMoreRef.current = true;
		setLoadingMore(true);
		setLoadMoreError(null);
		// Snapshot the scroll geometry so we can restore the user's viewport
		// after the older page is prepended to the message list.
		const previousScrollHeight = scroller.scrollHeight;
		const previousScrollTop = scroller.scrollTop;
		try {
			const page = await fetchTrainerHistory(threadId, undefined, {
				cursor: nextCursor,
				limit: PAGE_SIZE,
			});
			const older = page.messages.map(toUIMessage);
			const known = new Set(messagesRef.current.map((m) => m.id));
			const additions = older.filter((m) => !known.has(m.id));
			if (additions.length > 0) {
				setMessages([...additions, ...messagesRef.current]);
			}
			setNextCursor(page.nextCursor);
			setHasMore(page.hasMore);
			setTotalServerMessages(page.total);
			// Wait one frame so the new content is in the DOM, then re-anchor
			// the scroll position to the first previously-visible message.
			requestAnimationFrame(() => {
				const el = scrollRef.current;
				if (!el) return;
				const addedHeight = el.scrollHeight - previousScrollHeight;
				el.scrollTop = previousScrollTop + addedHeight;
				updateScrollButtons();
			});
		} catch (err) {
			console.error("Failed to load older messages:", err);
			setLoadMoreError(err instanceof Error ? err.message : "Load failed");
		} finally {
			loadingMoreRef.current = false;
			setLoadingMore(false);
		}
	}, [hasMore, nextCursor, threadId, setMessages, updateScrollButtons]);

	const onScroll = useCallback(() => {
		updateScrollButtons();
		const el = scrollRef.current;
		if (!el) return;
		if (
			hasMore &&
			!loadingMoreRef.current &&
			el.scrollTop <= TOP_SENTINEL_THRESHOLD_PX
		) {
			void loadOlderMessages();
		}
	}, [hasMore, loadOlderMessages, updateScrollButtons]);

	const hasPendingUploads = pendingAttachments.some(
		(p) => p.status === "processing" || p.status === "uploading",
	);
	const readyAttachments = pendingAttachments.filter(
		(p): p is PendingAttachment & { ref: TrainerAttachmentRef } =>
			p.status === "ready" && p.ref != null,
	);

	const uploadOne = useCallback(async (entry: PendingAttachment) => {
		setPendingAttachments((prev) =>
			prev.map((p) => (p.id === entry.id ? { ...p, status: "uploading" } : p)),
		);
		try {
			const processed = await processAttachmentImage(entry.file);
			const ref = await uploadTrainerAttachment(
				processed.blob,
				entry.file.name,
				processed.width,
				processed.height,
				processed.mediaType,
			);
			setPendingAttachments((prev) =>
				prev.map((p) =>
					p.id === entry.id ? { ...p, status: "ready", ref } : p,
				),
			);
		} catch (err) {
			setPendingAttachments((prev) =>
				prev.map((p) =>
					p.id === entry.id
						? {
								...p,
								status: "error",
								error: err instanceof Error ? err.message : "Upload failed",
							}
						: p,
				),
			);
		}
	}, []);

	const startAttachmentFiles = useCallback(
		(files: File[]) => {
			const images = files.filter((f) => f.type.startsWith("image/"));
			if (images.length === 0) return;
			setPendingAttachments((prev) => {
				const room = MAX_ATTACHMENTS_PER_MESSAGE - prev.length;
				const toAdd = images.slice(0, Math.max(0, room));
				const newEntries: PendingAttachment[] = toAdd.map((file) => ({
					id: crypto.randomUUID(),
					file,
					previewUrl: URL.createObjectURL(file),
					status: "processing",
				}));
				for (const entry of newEntries) {
					void uploadOne(entry);
				}
				return [...prev, ...newEntries];
			});
		},
		[uploadOne],
	);

	const removePending = useCallback((id: string) => {
		setPendingAttachments((prev) => {
			const removed = prev.find((p) => p.id === id);
			if (removed) URL.revokeObjectURL(removed.previewUrl);
			return prev.filter((p) => p.id !== id);
		});
	}, []);

	const retryPending = useCallback(
		(id: string) => {
			const entry = pendingAttachments.find((p) => p.id === id);
			if (entry) void uploadOne(entry);
		},
		[pendingAttachments, uploadOne],
	);

	const handleSend = useCallback(async () => {
		const text = inputRef.current.trim();
		if (isLoading) return;
		if (hasPendingUploads) return;
		if (!text && readyAttachments.length === 0) return;
		inputRef.current = "";
		if (textareaRef.current) textareaRef.current.value = "";
		setHasInput(false);

		if (readyAttachments.length > 0) {
			const parts: ContentPart[] = [];
			if (text) parts.push({ type: "text", content: text });
			for (const p of readyAttachments) {
				parts.push({
					type: "image",
					source: { type: "url", value: trainerAttachmentUrl(p.ref.id) },
					metadata: { attachment: p.ref },
				});
			}
			for (const p of pendingAttachments) URL.revokeObjectURL(p.previewUrl);
			setPendingAttachments([]);
			setTotalServerMessages((n) => n + 2);
			await sendMessage({ content: parts });
		} else {
			setTotalServerMessages((n) => n + 2);
			await sendMessage(text);
		}
	}, [
		isLoading,
		sendMessage,
		hasPendingUploads,
		readyAttachments,
		pendingAttachments,
	]);

	const handleKeyDown = useCallback(
		(e: React.KeyboardEvent<HTMLTextAreaElement>) => {
			if (e.key === "Enter" && !e.shiftKey) {
				e.preventDefault();
				handleSend();
			}
		},
		[handleSend],
	);

	// The run lives on the server, so detaching is not enough to stop it: it
	// would finish and be stored as if the athlete had let it run.
	const cancelActiveRun = useCallback(async () => {
		const cancelled = connectionRef.current?.cancelRun();
		stop();
		await cancelled;
	}, [stop]);

	const handleStop = useCallback(() => {
		setActionError(null);
		cancelActiveRun().catch((err: unknown) => {
			setActionError(errorMessage(err));
		});
	}, [cancelActiveRun]);

	const handleConfirmDelete = useCallback(
		async (messageId: string) => {
			setConfirmDeleteMessageId(null);
			setActionError(null);
			try {
				const deleted = await deleteTrainerMessage(threadId, messageId);
				setMessages(messagesRef.current.filter((m) => m.id !== messageId));
				setTotalServerMessages((n) => Math.max(0, n - deleted));
			} catch (err) {
				setActionError(errorMessage(err));
			}
		},
		[threadId, setMessages],
	);

	// Asks a question again: the server cuts the thread back to it, then
	// answers it anew. The question keeps its id and its attachments.
	const retryingRef = useRef(false);
	const handleRetry = useCallback(
		async (messageId: string) => {
			const retry = findRetryQuestion(messagesRef.current, messageId);
			if (!retry || retryingRef.current) return;
			retryingRef.current = true;
			setActionError(null);
			try {
				await cancelActiveRun();
				const deleted = await truncateTrainerHistory(
					threadId,
					retry.question.id,
				);
				setMessages(retry.kept);
				setTotalServerMessages((n) => Math.max(0, n - deleted) + 1);
			} catch (err) {
				setActionError(errorMessage(err));
				return;
			} finally {
				retryingRef.current = false;
			}
			await reload();
		},
		[threadId, cancelActiveRun, setMessages, reload],
	);

	const handleOpenAttachment = useCallback(
		(refs: TrainerAttachmentRef[], index: number) =>
			setLightbox({ refs, index }),
		[],
	);

	const isGeneralChat = activityId === "general";

	return (
		<div
			className="flex-1 flex flex-col min-h-0 min-w-0"
			style={{ touchAction: "manipulation" }}
			onDragOver={(e) => {
				if (e.dataTransfer?.types?.includes("Files")) {
					e.preventDefault();
				}
			}}
			onDrop={(e) => {
				if (e.dataTransfer?.files?.length) {
					e.preventDefault();
					startAttachmentFiles(Array.from(e.dataTransfer.files));
				}
			}}
		>
			<input
				ref={imageInputRef}
				type="file"
				accept="image/*"
				multiple
				className="hidden"
				onChange={(e) => {
					const files = e.target.files;
					if (files) startAttachmentFiles(Array.from(files));
					e.target.value = "";
				}}
			/>

			{/* Sub-header */}
			<div className="flex flex-wrap items-center gap-2 px-3 py-3 sm:gap-3 sm:px-6 sm:py-4 border-b border-[rgba(255,255,255,0.08)] bg-[#101114] shrink-0">
				<button
					type="button"
					onClick={onOpenThreads}
					className="flex items-center justify-center w-10 h-10 text-[#9ca1ab] hover:text-[#f3f4f6] bg-[#1c1e23]/70 hover:bg-[#272a31] border border-[rgba(255,255,255,0.08)] hover:border-[rgba(255,255,255,0.14)] rounded-lg transition-all duration-200 cursor-pointer md:hidden"
					title="Threads"
				>
					<Menu className="w-4 h-4" />
				</button>

				<div className="flex min-w-0 flex-1 flex-col">
					<span className="truncate text-sm font-semibold text-[#f3f4f6]">
						{isGeneralChat ? "Cycling Coach" : "AI Trainer"}
					</span>
					<span className="truncate text-xs text-[#9ca1ab]">
						{isWaiting && "Sending…"}
						{isStreaming && "Responding…"}
						{!isWaiting &&
							!isStreaming &&
							(coachModelName
								? `${coachModelName} via ${getModelProvider(activeModel) === "ollama-cloud" ? "Ollama Cloud" : "OpenRouter"} · ${totalServerMessages} message${totalServerMessages === 1 ? "" : "s"}`
								: "Coach")}
					</span>
				</div>
			</div>

			{/* Messages */}
			<div className="flex-1 relative min-h-0">
				<div
					ref={scrollRef}
					onScroll={onScroll}
					className="absolute inset-0 overflow-y-auto px-3 py-4 sm:px-6 sm:py-6 space-y-4"
				>
					{hasMore && (
						<div className="flex justify-center pt-1">
							{loadingMore ? (
								<span className="flex items-center gap-2 text-xs text-[#8a8f99]">
									<Loader2 className="w-3.5 h-3.5 animate-spin" />
									Loading earlier messages…
								</span>
							) : loadMoreError ? (
								<button
									type="button"
									onClick={() => void loadOlderMessages()}
									className="text-xs text-rose-400 hover:text-rose-300 cursor-pointer"
								>
									{loadMoreError} · Tap to retry
								</button>
							) : (
								<span className="text-[11px] text-[#484c55]">
									Scroll up for older messages
								</span>
							)}
						</div>
					)}

					{messages.length === 0 && !hasMore && (
						<div className="flex flex-col items-center justify-center h-full text-center gap-3 opacity-50">
							<div className="w-12 h-12 rounded-lg bg-[#6aa6ff]/20 flex items-center justify-center">
								<Send className="w-5 h-5 text-[#6aa6ff]" />
							</div>
							<p className="text-sm text-[#9ca1ab]">
								Paste your activity data below and ask your trainer anything.
							</p>
						</div>
					)}

					{messages.map((msg) => (
						<ChatMessageRow
							key={msg.id}
							msg={msg}
							isCurrentlyStreaming={isStreaming && msg.id === lastMessageId}
							externalToolCalls={toolCalls}
							onDelete={setConfirmDeleteMessageId}
							onRetry={handleRetry}
							attachmentsBlindToModel={attachmentsBlindToModel}
							onOpenAttachment={handleOpenAttachment}
						/>
					))}

					{isWaiting && (
						<div className="flex justify-start">
							<div className="bg-[#1c1e23]/80 border border-[rgba(255,255,255,0.08)] rounded-lg px-4 py-3">
								<DotsLoader />
							</div>
						</div>
					)}

					{hasNoReply && (
						<p className="text-xs text-[#8a8f99]">
							The coach did not reply. Retry your message to ask again.
						</p>
					)}

					{(actionError || error) && (
						<div className="flex justify-start">
							<div className="min-w-0 max-w-[calc(100%-1rem)] overflow-hidden rounded-lg px-4 py-3 text-sm bg-rose-500/10 border border-rose-500/20 text-rose-400 [overflow-wrap:anywhere] sm:max-w-[80%]">
								Error: {actionError ?? error?.message}
							</div>
						</div>
					)}

					<div ref={bottomRef} />
				</div>

				{(showScrollTop || showScrollBottom) && (
					<div className="absolute bottom-3 right-3 sm:bottom-4 sm:right-5 flex flex-col gap-1.5 z-10">
						{showScrollTop && (
							<button
								type="button"
								onClick={scrollToTop}
								title="Scroll to top"
								className="flex items-center justify-center w-8 h-8 rounded-lg bg-[#1c1e23]/90 hover:bg-[#272a31] border border-[rgba(255,255,255,0.12)] hover:border-[rgba(255,255,255,0.20)] text-[#8a8f99] hover:text-[#b6d2ff] transition-all duration-200 cursor-pointer backdrop-blur-sm shadow-lg"
							>
								<ArrowUp className="w-3.5 h-3.5" />
							</button>
						)}
						{showScrollBottom && (
							<button
								type="button"
								onClick={scrollToBottom}
								title="Scroll to bottom"
								className="flex items-center justify-center w-8 h-8 rounded-lg bg-[#1c1e23]/90 hover:bg-[#272a31] border border-[rgba(255,255,255,0.12)] hover:border-[rgba(255,255,255,0.20)] text-[#8a8f99] hover:text-[#b6d2ff] transition-all duration-200 cursor-pointer backdrop-blur-sm shadow-lg"
							>
								<ArrowDown className="w-3.5 h-3.5" />
							</button>
						)}
					</div>
				)}
				{confirmDeleteMessageId && (
					<ConfirmDialog
						message="Are you sure you want to delete this message?"
						onConfirm={() => handleConfirmDelete(confirmDeleteMessageId)}
						onCancel={() => setConfirmDeleteMessageId(null)}
					/>
				)}
			</div>

			{/* Input bar */}
			<div className="px-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-2 sm:px-6 sm:pb-6 sm:pt-3 border-t border-[rgba(255,255,255,0.08)] bg-[#101114] shrink-0">
				<div className="flex flex-col gap-2 bg-[#1c1e23]/60 border border-[rgba(255,255,255,0.10)] rounded-lg px-3 py-2.5 sm:px-4 sm:py-3">
					<PendingAttachmentStrip
						pending={pendingAttachments}
						onRemove={removePending}
						onRetry={retryPending}
					/>
					<textarea
						defaultValue={initialInput}
						ref={textareaRef}
						onChange={(e) => {
							inputRef.current = e.target.value;
							const next = !!e.target.value.trim();
							if (next !== hasInput) setHasInput(next);
						}}
						onKeyDown={handleKeyDown}
						onPaste={(e) => {
							const files = Array.from(e.clipboardData?.files ?? []);
							const images = files.filter((f) => f.type.startsWith("image/"));
							if (images.length > 0) {
								e.preventDefault();
								startAttachmentFiles(images);
							}
						}}
						placeholder="Ask your trainer..."
						rows={1}
						className="w-full resize-none bg-transparent text-base sm:text-sm text-[#f3f4f6] placeholder-[#484c55] outline-none leading-relaxed"
						style={{ maxHeight: "200px", fieldSizing: "content" }}
					/>
					<div className="flex items-center gap-2">
						<button
							type="button"
							onClick={() => imageInputRef.current?.click()}
							disabled={
								isLoading ||
								pendingAttachments.length >= MAX_ATTACHMENTS_PER_MESSAGE
							}
							title={
								pendingAttachments.length >= MAX_ATTACHMENTS_PER_MESSAGE
									? "Max 4 images per message"
									: isLoading
										? "Wait for the response to finish"
										: "Attach images"
							}
							className="flex items-center justify-center w-8 h-8 rounded-lg bg-[#6aa6ff]/10 hover:bg-[#6aa6ff]/20 border border-[#6aa6ff]/20 text-[#b6d2ff] transition-all duration-200 cursor-pointer shrink-0 disabled:opacity-40 disabled:cursor-not-allowed"
						>
							<Paperclip className="w-4 h-4" />
						</button>
						<ModelPicker
							currentModel={threadModel}
							defaultModel={defaultModel}
							availableModels={availableModels}
							onChange={onModelChange}
							favorites={favorites}
							onToggleFavorite={onToggleFavorite}
						/>
						<div className="ml-auto">
							{isLoading ? (
								<button
									type="button"
									onClick={handleStop}
									title="Stop generation"
									className="flex items-center justify-center w-8 h-8 rounded-lg bg-rose-500/20 hover:bg-rose-500/30 border border-rose-500/30 text-rose-400 transition-all duration-200 cursor-pointer shrink-0"
								>
									<Square className="w-3.5 h-3.5 fill-current" />
								</button>
							) : (
								<button
									type="button"
									onClick={handleSend}
									disabled={
										(!hasInput && readyAttachments.length === 0) ||
										hasPendingUploads
									}
									title={hasPendingUploads ? "Uploading…" : "Send message"}
									className="flex items-center justify-center w-8 h-8 rounded-lg bg-[#6aa6ff]/20 hover:bg-[#6aa6ff]/30 border border-[#6aa6ff]/30 text-[#6aa6ff] transition-all duration-200 cursor-pointer shrink-0 disabled:opacity-40 disabled:cursor-not-allowed"
								>
									{hasPendingUploads ? (
										<Loader2 className="w-3.5 h-3.5 animate-spin" />
									) : (
										<Send className="w-3.5 h-3.5" />
									)}
								</button>
							)}
						</div>
					</div>
				</div>
			</div>
			{lightbox && (
				<AttachmentLightbox
					attachments={lightbox.refs}
					index={lightbox.index}
					onClose={() => setLightbox(null)}
					onIndexChange={(index) => setLightbox({ ...lightbox, index })}
				/>
			)}
		</div>
	);
}
