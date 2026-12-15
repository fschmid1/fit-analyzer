import { Activity, Settings, Upload } from "lucide-react";
import { Link, useMatch } from "react-router-dom";
import type { UserInfo } from "../lib/api";
import { UserAvatar } from "./UserAvatar";

interface HeaderProps {
	onUploadNew: () => void;
	user?: UserInfo | null;
}

export function Header({ onUploadNew, user }: HeaderProps) {
	const isAnalysis = useMatch("/activity/:id");
	const isSettings = useMatch("/settings");

	return (
		<header className="md:hidden sticky top-0 z-50 flex items-center justify-between gap-3 px-4 py-3 border-b border-[rgba(255,255,255,0.08)] bg-[#121311]/95 backdrop-blur">
			<Link to="/" className="flex items-center gap-2.5 min-w-0">
				<div className="flex items-center justify-center w-8 h-8 rounded-lg bg-[#c5e86c] shrink-0">
					<Activity className="w-4 h-4 text-[#15160f]" />
				</div>
				<h1 className="text-base font-bold text-[#f1f0ea] leading-tight truncate">
					FIT Analyzer
				</h1>
			</Link>

			<div className="flex items-center gap-1.5 shrink-0">
				{isAnalysis && (
					<button
						type="button"
						onClick={onUploadNew}
						className="flex items-center justify-center w-9 h-9 rounded-lg text-[#a5a499] hover:text-[#f1f0ea] hover:bg-white/[0.06] transition-colors cursor-pointer focus:outline-none focus-visible:ring-1 focus-visible:ring-[#c5e86c]/50"
						title="Load New File"
					>
						<Upload className="w-[18px] h-[18px]" />
					</button>
				)}
				<Link
					to="/settings"
					className={`flex items-center justify-center w-9 h-9 rounded-lg transition-colors focus:outline-none focus-visible:ring-1 focus-visible:ring-[#c5e86c]/50 ${
						isSettings
							? "text-[#d9f0a3] bg-[#c5e86c]/20"
							: "text-[#a5a499] hover:text-[#f1f0ea] hover:bg-white/[0.06]"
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
