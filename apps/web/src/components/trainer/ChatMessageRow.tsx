import { memo } from "react";
import type { UIMessage } from "@tanstack/ai-react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { EyeOff } from "lucide-react";
import { ThinkingBlock } from "./ThinkingBlock";
import { DotsLoader } from "./DotsLoader";
import { MessageActions } from "./MessageActions";
import { ToolCallCard } from "./ToolCallCard";
import { AttachmentGrid } from "./AttachmentGrid";
import {
	getAttachmentRefs,
	getTextContent,
	getThinkingContent,
	getToolCallsFromParts,
	formatTime,
} from "./trainerHelpers";
import type { TrainerAttachmentRef, UIToolCall } from "@fit-analyzer/shared";
import { trainerAttachmentUrl } from "../../lib/api";
import { mdComponents } from "./markdownComponents";

interface ChatMessageRowProps {
	msg: UIMessage;
	msgIndex: number;
	isLastMsg: boolean;
	isCurrentlyStreaming: boolean;
	externalToolCalls?: UIToolCall[];
	onDelete: (messageId: string) => void;
	onRetry: (msgIndex: number) => void;
	/** When false, the thread's model can't see images — show a chip. */
	attachmentsBlindToModel?: boolean;
	onOpenAttachment?: (refs: TrainerAttachmentRef[], index: number) => void;
}

function ChatMessageRowInner({
	msg,
	msgIndex,
	isCurrentlyStreaming,
	externalToolCalls,
	onDelete,
	onRetry,
	attachmentsBlindToModel,
	onOpenAttachment,
}: ChatMessageRowProps) {
	const isUser = msg.role === "user";
	const text = getTextContent(msg);
	const thinkingContent = getThinkingContent(msg);
	const isThinkingPhase = isCurrentlyStreaming && !!thinkingContent && !text;
	const toolCallsFromParts = getToolCallsFromParts(msg);
	const externalById = new Map(
		(externalToolCalls ?? []).map((tc) => [tc.id, tc]),
	);
	const toolCalls = toolCallsFromParts.map(
		(tc) => externalById.get(tc.id) ?? tc,
	);
	const attachments = getAttachmentRefs(msg);

	if (isUser) {
		if (!text && attachments.length === 0) return null;
		return (
			<div className="flex flex-col items-end gap-1">
				<div className="min-w-0 max-w-[calc(100%-1rem)] overflow-hidden rounded-lg px-3 py-2.5 text-sm leading-relaxed break-words bg-[#c5e86c]/20 border border-[#c5e86c]/30 text-[#e9e7dc] whitespace-pre-wrap [overflow-wrap:anywhere] sm:max-w-[80%] sm:px-4 sm:py-3 sm:text-base">
					{attachments.length > 0 && (
						<AttachmentGrid
							attachments={attachments}
							onOpen={onOpenAttachment}
						/>
					)}
					{attachmentsBlindToModel && attachments.length > 0 && (
						<div className="flex items-center gap-1 mt-1.5 mb-1 text-[11px] text-amber-400/80">
							<EyeOff className="w-3 h-3" />
							<span>Not visible to this model</span>
						</div>
					)}
					{text}
				</div>
				<div className="flex items-center gap-2 pr-1">
					<MessageActions
						msg={msg}
						isCurrentlyStreaming={isCurrentlyStreaming}
						onDelete={() => onDelete(msg.id)}
						onRetry={() => onRetry(msgIndex)}
						canRetry={true}
					/>
					<span className="text-[10px] text-[#48483f]">
						{formatTime(msg.createdAt)}
					</span>
				</div>
			</div>
		);
	}

	return (
		<div className="flex flex-col items-start gap-1">
			<div className="min-w-0 max-w-[calc(100%-1rem)] overflow-hidden rounded-lg px-3 py-2.5 text-sm leading-relaxed break-words bg-[#1c1d19]/80 border border-[rgba(255,255,255,0.08)] text-[#d9f0a3] [overflow-wrap:anywhere] sm:max-w-[80%] sm:px-4 sm:py-3 sm:text-base">
				{thinkingContent && (
					<ThinkingBlock
						content={thinkingContent}
						isStreaming={isThinkingPhase}
					/>
				)}
				{toolCalls.length > 0 && (
					<div className="flex flex-col gap-1.5">
						{toolCalls.map((tc) => (
							<ToolCallCard key={tc.id} toolCall={tc} />
						))}
					</div>
				)}
				{text ? (
					<ReactMarkdown remarkPlugins={[remarkGfm]} components={mdComponents}>
						{text}
					</ReactMarkdown>
				) : isCurrentlyStreaming && !thinkingContent ? (
					<DotsLoader />
				) : null}
				{isCurrentlyStreaming && text && (
					<span className="inline-block w-0.5 h-4 bg-[#c5e86c] animate-pulse ml-0.5 align-middle" />
				)}
			</div>
			<div className="flex items-center gap-2 pl-1">
				<MessageActions
					msg={msg}
					isCurrentlyStreaming={isCurrentlyStreaming}
					onDelete={() => onDelete(msg.id)}
					onRetry={() => onRetry(msgIndex)}
					canRetry={true}
				/>
				{!isCurrentlyStreaming && text && (
					<span className="text-[10px] text-[#48483f]">
						{formatTime(msg.createdAt)}
					</span>
				)}
			</div>
		</div>
	);
}

export const ChatMessageRow = memo(ChatMessageRowInner);
