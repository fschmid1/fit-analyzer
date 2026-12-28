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
	isEmptyMessage,
} from "./trainerHelpers";
import type { TrainerAttachmentRef, UIToolCall } from "@fit-analyzer/shared";
import { trainerAttachmentUrl } from "../../lib/api";
import { mdComponents } from "./markdownComponents";

interface ChatMessageRowProps {
	msg: UIMessage;
	isCurrentlyStreaming: boolean;
	externalToolCalls?: UIToolCall[];
	onDelete: (messageId: string) => void;
	onRetry: (messageId: string) => void;
	/** When false, the thread's model can't see images — show a chip. */
	attachmentsBlindToModel?: boolean;
	onOpenAttachment?: (refs: TrainerAttachmentRef[], index: number) => void;
}

const remarkPlugins = [remarkGfm];

// Parsing dominates the cost of a row, so it is redone only when the text
// itself changes.
const Markdown = memo(function Markdown({ text }: { text: string }) {
	return (
		<ReactMarkdown remarkPlugins={remarkPlugins} components={mdComponents}>
			{text}
		</ReactMarkdown>
	);
});

function ChatMessageRowInner({
	msg,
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
				<div className="min-w-0 max-w-[calc(100%-1rem)] overflow-hidden rounded-lg px-3 py-2.5 text-sm leading-relaxed break-words bg-[#6aa6ff]/20 border border-[#6aa6ff]/30 text-[#e8eaee] whitespace-pre-wrap [overflow-wrap:anywhere] sm:max-w-[80%] sm:px-4 sm:py-3 sm:text-base">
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
						onRetry={() => onRetry(msg.id)}
						canRetry={true}
					/>
					<span className="text-[10px] text-[#484c55]">
						{formatTime(msg.createdAt)}
					</span>
				</div>
			</div>
		);
	}

	if (!isCurrentlyStreaming && isEmptyMessage(msg)) return null;

	return (
		<div className="flex flex-col items-start gap-1">
			<div className="min-w-0 max-w-[calc(100%-1rem)] overflow-hidden rounded-lg px-3 py-2.5 text-sm leading-relaxed break-words bg-[#1c1e23]/80 border border-[rgba(255,255,255,0.08)] text-[#b6d2ff] [overflow-wrap:anywhere] sm:max-w-[80%] sm:px-4 sm:py-3 sm:text-base">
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
					<Markdown text={text} />
				) : isCurrentlyStreaming && !thinkingContent ? (
					<DotsLoader />
				) : null}
				{isCurrentlyStreaming && text && (
					<span className="inline-block w-0.5 h-4 bg-[#6aa6ff] animate-pulse ml-0.5 align-middle" />
				)}
			</div>
			<div className="flex items-center gap-2 pl-1">
				<MessageActions
					msg={msg}
					isCurrentlyStreaming={isCurrentlyStreaming}
					onDelete={() => onDelete(msg.id)}
					onRetry={() => onRetry(msg.id)}
					canRetry={true}
				/>
				{!isCurrentlyStreaming && text && (
					<span className="text-[10px] text-[#484c55]">
						{formatTime(msg.createdAt)}
					</span>
				)}
			</div>
		</div>
	);
}

export const ChatMessageRow = memo(ChatMessageRowInner);
