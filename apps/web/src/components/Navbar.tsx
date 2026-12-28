import {
	Activity,
	BarChart3,
	BotMessageSquare,
	Calendar,
	CalendarClock,
	History,
	Inbox,
	Settings,
	Upload,
} from "lucide-react";
import { NavLink, useMatch } from "react-router-dom";
import type { UserInfo } from "../lib/api";
import { UserAvatar } from "./UserAvatar";
import { UnreadBadge } from "./UnreadBadge";

const NAV_ITEMS = [
	{ to: "/", label: "History", icon: History, end: true },
	{ to: "/trainer", label: "Trainer", icon: BotMessageSquare, end: false },
	{ to: "/stats", label: "Stats", icon: BarChart3, end: false },
	{ to: "/plan", label: "Plan", icon: CalendarClock, end: false },
	{ to: "/inbox", label: "Inbox", icon: Inbox, end: false },
	{ to: "/events", label: "Events", icon: Calendar, end: false },
] as const;

const MOBILE_TAB_ITEMS = NAV_ITEMS;

interface SidebarProps {
	onUploadNew: () => void;
	user?: UserInfo | null;
	unreadCount?: number;
}

export function Sidebar({ onUploadNew, user, unreadCount = 0 }: SidebarProps) {
	const isAnalysis = useMatch("/activity/:id");

	return (
		<aside className="hidden md:flex md:w-60 lg:w-64 shrink-0 flex-col border-r border-[rgba(255,255,255,0.08)] bg-[#17181c]">
			<div className="flex items-center gap-3 px-5 pt-6 pb-5">
				<div className="flex items-center justify-center w-9 h-9 rounded-xl bg-[#6aa6ff] shrink-0">
					<Activity className="w-5 h-5 text-[#0c111b]" />
				</div>
				<div className="min-w-0">
					<p className="text-sm font-bold text-[#f3f4f6] leading-tight truncate">
						FIT Analyzer
					</p>
					<p className="text-[11px] text-[#6f747e] leading-tight truncate">
						Training Data Visualization
					</p>
				</div>
			</div>

			<nav className="flex flex-col gap-1 px-3 py-2">
				<p className="px-3 pb-2 text-[10px] font-semibold uppercase tracking-widest text-[#6f747e]">
					Navigate
				</p>
				{NAV_ITEMS.map((item) => {
					const Icon = item.icon;
					return (
						<NavLink
							key={item.to}
							to={item.to}
							end={item.end}
							className={({ isActive }) =>
								`group relative flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium transition-colors duration-150 cursor-pointer focus:outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-[#6aa6ff]/50 ${
									isActive
										? "bg-[#6aa6ff]/15 text-[#f3f4f6]"
										: "text-[#9ca1ab] hover:bg-white/[0.04] hover:text-[#f3f4f6]"
								}`
							}
						>
							{({ isActive }) => (
								<>
									{isActive && (
										<span className="absolute left-0 top-1/2 h-5 w-[3px] -translate-y-1/2 rounded-r-full bg-[#6aa6ff]" />
									)}
									<Icon
										className={`w-[18px] h-[18px] shrink-0 transition-colors ${
											isActive
												? "text-[#a3c6ff]"
												: "text-[#6f747e] group-hover:text-[#9ca1ab]"
										}`}
									/>
									{item.label}
									{item.to === "/inbox" && (
										<UnreadBadge
											count={unreadCount}
											className="ml-auto min-w-5 px-1.5 py-0.5"
										/>
									)}
								</>
							)}
						</NavLink>
					);
				})}

				{isAnalysis && (
					<button
						type="button"
						onClick={onUploadNew}
						className="group flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium text-[#9ca1ab] hover:bg-white/[0.04] hover:text-[#f3f4f6] transition-colors duration-150 cursor-pointer focus:outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-[#6aa6ff]/50"
					>
						<Upload className="w-[18px] h-[18px] shrink-0 text-[#6f747e] group-hover:text-[#9ca1ab]" />
						Load New File
					</button>
				)}
			</nav>

			<div className="mt-auto border-t border-[rgba(255,255,255,0.08)] p-3">
				<NavLink
					to="/settings"
					className={({ isActive }) =>
						`group relative flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium transition-colors duration-150 cursor-pointer focus:outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-[#6aa6ff]/50 ${
							isActive
								? "bg-[#6aa6ff]/15 text-[#f3f4f6]"
								: "text-[#9ca1ab] hover:bg-white/[0.04] hover:text-[#f3f4f6]"
						}`
					}
				>
					{({ isActive }) => (
						<>
							{isActive && (
								<span className="absolute left-0 top-1/2 h-5 w-[3px] -translate-y-1/2 rounded-r-full bg-[#6aa6ff]" />
							)}
							<Settings
								className={`w-[18px] h-[18px] shrink-0 transition-colors ${
									isActive
										? "text-[#a3c6ff]"
										: "text-[#6f747e] group-hover:text-[#9ca1ab]"
								}`}
							/>
							Settings
						</>
					)}
				</NavLink>

				{user && (
					<div className="mt-2 flex items-center gap-3 rounded-lg px-3 py-2">
						<UserAvatar user={user} size="sm" />
						<div className="min-w-0">
							<p className="text-sm font-medium text-[#f3f4f6] leading-tight truncate">
								{user.name || user.username}
							</p>
							{user.name && user.username && user.name !== user.username && (
								<p className="text-xs text-[#9ca1ab] leading-tight truncate">
									{user.username}
								</p>
							)}
						</div>
					</div>
				)}
			</div>
		</aside>
	);
}

export function MobileTabBar({ unreadCount = 0 }: { unreadCount?: number }) {
	return (
		<nav className="md:hidden shrink-0 flex items-stretch border-t border-[rgba(255,255,255,0.09)] bg-[#17181c]/95 backdrop-blur pb-[env(safe-area-inset-bottom)]">
			{MOBILE_TAB_ITEMS.map((item) => {
				const Icon = item.icon;
				return (
					<NavLink
						key={item.to}
						to={item.to}
						end={item.end}
						className={({ isActive }) =>
							`flex flex-1 flex-col items-center justify-center gap-0.5 pt-2 pb-1.5 text-[10px] font-medium transition-colors cursor-pointer focus:outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-[#6aa6ff]/50 ${
								isActive
									? "text-[#b6d2ff]"
									: "text-[#6f747e] active:text-[#9ca1ab]"
							}`
						}
					>
						{({ isActive }) => (
							<>
								<span
									className={`relative flex items-center justify-center rounded-full px-3 py-1 transition-colors ${
										isActive ? "bg-[#6aa6ff]/20" : ""
									}`}
								>
									<Icon className="w-5 h-5" />
									{item.to === "/inbox" && (
										<UnreadBadge
											count={unreadCount}
											className="absolute -right-1 -top-1 text-[9px]"
										/>
									)}
								</span>
								{item.label}
							</>
						)}
					</NavLink>
				);
			})}
		</nav>
	);
}
