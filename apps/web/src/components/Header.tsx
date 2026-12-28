import { Activity, Bell, Settings, Upload } from "lucide-react";
import { Link, useMatch } from "react-router-dom";
import type { UserInfo } from "../lib/api";
import { UserAvatar } from "./UserAvatar";
import { UnreadBadge } from "./UnreadBadge";

interface HeaderProps {
	onUploadNew: () => void;
	user?: UserInfo | null;
	unreadCount?: number;
}

export function Header({ onUploadNew, user, unreadCount = 0 }: HeaderProps) {
	const isAnalysis = useMatch("/activity/:id");
	const isSettings = useMatch("/settings");
	const isInbox = useMatch("/inbox");

	return (
		<header className="md:hidden sticky top-0 z-50 flex items-center justify-between gap-3 px-4 py-3 border-b border-[rgba(255,255,255,0.08)] bg-[#101114]/95 backdrop-blur">
			<Link to="/" className="flex items-center gap-2.5 min-w-0">
				<div className="flex items-center justify-center w-8 h-8 rounded-lg bg-[#6aa6ff] shrink-0">
					<Activity className="w-4 h-4 text-[#0c111b]" />
				</div>
				<h1 className="text-base font-bold text-[#f3f4f6] leading-tight truncate">
					FIT Analyzer
				</h1>
			</Link>

			<div className="flex items-center gap-1.5 shrink-0">
				{isAnalysis && (
					<button
						type="button"
						onClick={onUploadNew}
						className="flex items-center justify-center w-9 h-9 rounded-lg text-[#9ca1ab] hover:text-[#f3f4f6] hover:bg-white/[0.06] transition-colors cursor-pointer focus:outline-none focus-visible:ring-1 focus-visible:ring-[#6aa6ff]/50"
						title="Load New File"
					>
						<Upload className="w-[18px] h-[18px]" />
					</button>
				)}
				<Link
					to="/inbox"
					className={`relative flex items-center justify-center w-9 h-9 rounded-lg transition-colors focus:outline-none focus-visible:ring-1 focus-visible:ring-[#6aa6ff]/50 ${
						isInbox
							? "text-[#b6d2ff] bg-[#6aa6ff]/20"
							: "text-[#9ca1ab] hover:text-[#f3f4f6] hover:bg-white/[0.06]"
					}`}
					title="Inbox"
				>
					<Bell className="w-[18px] h-[18px]" />
					<UnreadBadge
						count={unreadCount}
						className="absolute -right-0.5 -top-0.5 text-[9px]"
					/>
				</Link>
				<Link
					to="/settings"
					className={`flex items-center justify-center w-9 h-9 rounded-lg transition-colors focus:outline-none focus-visible:ring-1 focus-visible:ring-[#6aa6ff]/50 ${
						isSettings
							? "text-[#b6d2ff] bg-[#6aa6ff]/20"
							: "text-[#9ca1ab] hover:text-[#f3f4f6] hover:bg-white/[0.06]"
					}`}
					title="Settings"
				>
					<Settings className="w-[18px] h-[18px]" />
				</Link>
				{user && (
					<div className="ml-1">
						<UserAvatar user={user} size="sm" />
					</div>
				)}
			</div>
		</header>
	);
}
