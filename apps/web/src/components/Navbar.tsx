import {
	Activity,
	BarChart3,
	BotMessageSquare,
	Calendar,
	CalendarClock,
	History,
	Settings,
	Upload,
} from "lucide-react";
import { NavLink, useMatch } from "react-router-dom";
import type { UserInfo } from "../lib/api";
import { UserAvatar } from "./UserAvatar";

const NAV_ITEMS = [
	{ to: "/", label: "History", icon: History, end: true },
	{ to: "/trainer", label: "Trainer", icon: BotMessageSquare, end: false },
	{ to: "/stats", label: "Stats", icon: BarChart3, end: false },
	{ to: "/plan", label: "Plan", icon: CalendarClock, end: false },
	{ to: "/events", label: "Events", icon: Calendar, end: false },
] as const;

const MOBILE_TAB_ITEMS = NAV_ITEMS;

interface SidebarProps {
	onUploadNew: () => void;
	user?: UserInfo | null;
}

export function Sidebar({ onUploadNew, user }: SidebarProps) {
	const isAnalysis = useMatch("/activity/:id");

	return (
		<aside className="hidden md:flex md:w-60 lg:w-64 shrink-0 flex-col border-r border-[rgba(139,92,246,0.1)] bg-[#120e22]">
			<div className="flex items-center gap-3 px-5 pt-6 pb-5">
				<div className="flex items-center justify-center w-9 h-9 rounded-xl bg-gradient-to-br from-[#8b5cf6] to-[#6d28d9] shadow-[0_0_20px_rgba(139,92,246,0.25)] shrink-0">
					<Activity className="w-5 h-5 text-white" />
				</div>
				<div className="min-w-0">
					<p className="text-sm font-bold text-[#f1f5f9] leading-tight truncate">
						FIT Analyzer
					</p>
					<p className="text-[11px] text-[#64748b] leading-tight truncate">
						Training Data Visualization
					</p>
				</div>
			</div>

			<nav className="flex flex-col gap-1 px-3 py-2">
				<p className="px-3 pb-2 text-[10px] font-semibold uppercase tracking-widest text-[#64748b]">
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
								`group relative flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium transition-colors duration-150 cursor-pointer ${
									isActive
										? "bg-[#8b5cf6]/15 text-[#f1f5f9]"
										: "text-[#94a3b8] hover:bg-white/[0.04] hover:text-[#f1f5f9]"
								}`
							}
						>
							{({ isActive }) => (
								<>
									{isActive && (
										<span className="absolute left-0 top-1/2 h-5 w-[3px] -translate-y-1/2 rounded-r-full bg-[#8b5cf6]" />
									)}
									<Icon
										className={`w-[18px] h-[18px] shrink-0 transition-colors ${
											isActive
												? "text-[#a78bfa]"
												: "text-[#64748b] group-hover:text-[#94a3b8]"
										}`}
									/>
									{item.label}
								</>
							)}
						</NavLink>
					);
				})}

				{isAnalysis && (
					<button
						type="button"
						onClick={onUploadNew}
						className="group flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium text-[#94a3b8] hover:bg-white/[0.04] hover:text-[#f1f5f9] transition-colors duration-150 cursor-pointer"
					>
						<Upload className="w-[18px] h-[18px] shrink-0 text-[#64748b] group-hover:text-[#94a3b8]" />
						Load New File
					</button>
				)}
			</nav>

			<div className="mt-auto border-t border-[rgba(139,92,246,0.1)] p-3">
				<NavLink
					to="/settings"
					className={({ isActive }) =>
						`group relative flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium transition-colors duration-150 cursor-pointer ${
							isActive
								? "bg-[#8b5cf6]/15 text-[#f1f5f9]"
								: "text-[#94a3b8] hover:bg-white/[0.04] hover:text-[#f1f5f9]"
						}`
					}
				>
					{({ isActive }) => (
						<>
							{isActive && (
								<span className="absolute left-0 top-1/2 h-5 w-[3px] -translate-y-1/2 rounded-r-full bg-[#8b5cf6]" />
							)}
							<Settings
								className={`w-[18px] h-[18px] shrink-0 transition-colors ${
									isActive
										? "text-[#a78bfa]"
										: "text-[#64748b] group-hover:text-[#94a3b8]"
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
							<p className="text-sm font-medium text-[#f1f5f9] leading-tight truncate">
								{user.name || user.username}
							</p>
							{user.name && user.username && user.name !== user.username && (
								<p className="text-xs text-[#94a3b8] leading-tight truncate">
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

export function MobileTabBar() {
	return (
		<nav className="md:hidden shrink-0 flex items-stretch border-t border-[rgba(139,92,246,0.12)] bg-[#120e22]/95 backdrop-blur pb-[env(safe-area-inset-bottom)]">
			{MOBILE_TAB_ITEMS.map((item) => {
				const Icon = item.icon;
				return (
					<NavLink
						key={item.to}
						to={item.to}
						end={item.end}
						className={({ isActive }) =>
							`flex flex-1 flex-col items-center justify-center gap-0.5 pt-2 pb-1.5 text-[10px] font-medium transition-colors cursor-pointer ${
								isActive
									? "text-[#c4b5fd]"
									: "text-[#64748b] active:text-[#94a3b8]"
							}`
						}
					>
						{({ isActive }) => (
							<>
								<span
									className={`flex items-center justify-center rounded-full px-3 py-1 transition-colors ${
										isActive ? "bg-[#8b5cf6]/20" : ""
									}`}
								>
									<Icon className="w-5 h-5" />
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
