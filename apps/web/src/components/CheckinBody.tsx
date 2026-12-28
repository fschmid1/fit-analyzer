import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import type { UIToolCall } from "@fit-analyzer/shared";
import { mdComponents } from "./trainer/markdownComponents";
import { ToolCallCard } from "./trainer/ToolCallCard";

/** The coach's markdown body and its successful Tool cards. */
export function CheckinBody({
	body,
	toolCalls,
	className = "",
}: {
	body: string;
	toolCalls: UIToolCall[];
	className?: string;
}) {
	return (
		<>
			<div className={`text-sm leading-relaxed text-[#b6d2ff] ${className}`}>
				<ReactMarkdown remarkPlugins={[remarkGfm]} components={mdComponents}>
					{body}
				</ReactMarkdown>
			</div>
			{toolCalls.length > 0 && (
				<div className="mt-3 flex flex-col gap-1.5">
					{toolCalls.map((toolCall) => (
						<ToolCallCard key={toolCall.id} toolCall={toolCall} />
					))}
				</div>
			)}
		</>
	);
}
