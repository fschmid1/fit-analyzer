import type { ReactNode } from "react";
import {
	Loader2,
	Link2,
	Link2Off,
	RefreshCw,
	Webhook,
	WebhookOff,
} from "lucide-react";
import { AnimatedButton } from "./AnimatedButton";
import { ConnectCard } from "./ConnectCard";
import { SettingsBanner } from "../pages/settings/settingsShared";
import type { DaysBack, SyncConnectionState } from "./useSyncConnection";

interface SyncProviderCardProps<TStatus extends { connected: boolean }>
	extends SyncConnectionState<TStatus> {
	title: string;
	accent: string;
	connectClassName: string;
	icon: ReactNode;
	statusText: string;
	connectLabel: string;
	disconnectLabel: string;
	syncDescription: string;
	webhookIdleText: string;
	children?: ReactNode;
}

const SYNC_BUTTON =
	"flex items-center gap-2 justify-center px-4 py-2 text-sm font-medium text-[#b6d2ff] bg-[#6aa6ff]/10 hover:bg-[#6aa6ff]/20 border border-[#6aa6ff]/20 hover:border-[#6aa6ff]/40 rounded-xl transition-[color,background-color,border-color] duration-200 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed";

const WEBHOOK_BUTTON = (registered: boolean) =>
	`flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg transition-[color,background-color,border-color] duration-200 cursor-pointer disabled:opacity-50 shrink-0 sm:ml-3 ${
		registered
			? "text-[#9ca1ab] hover:text-red-400 bg-transparent hover:bg-red-500/10"
			: "text-[#b6d2ff] bg-[#6aa6ff]/10 hover:bg-[#6aa6ff]/20 border border-[#6aa6ff]/20 hover:border-[#6aa6ff]/40"
	}`;

export function SyncProviderCard<TStatus extends { connected: boolean }>({
	title,
	accent,
	connectClassName,
	icon,
	statusText,
	connectLabel,
	disconnectLabel,
	syncDescription,
	webhookIdleText,
	children,
	status,
	loading,
	syncing,
	disconnecting,
	webhookLoading,
	webhookRegistered,
	daysBack,
	notification,
	setDaysBack,
	handleConnect,
	handleSync,
	handleDisconnect,
	handleRegisterWebhook,
	handleUnregisterWebhook,
}: SyncProviderCardProps<TStatus>) {
	return (
		<ConnectCard
			title={title}
			accent={accent}
			loading={loading}
			connected={status?.connected ?? null}
			statusText={loading ? "Checking connection…" : statusText}
			icon={icon}
		>
			{notification && <SettingsBanner notification={notification} />}
			{!loading &&
				(!status?.connected ? (
					<AnimatedButton
						onClick={handleConnect}
						className={`flex items-center justify-center gap-2 w-full px-4 py-2.5 text-sm font-medium text-white rounded-xl transition-colors duration-200 cursor-pointer ${connectClassName}`}
					>
						<Link2 className="w-4 h-4" />
						{connectLabel}
					</AnimatedButton>
				) : (
					<div className="flex flex-col gap-3">
						<div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
							<select
								value={daysBack}
								onChange={(e) => {
									const val = e.target.value;
									setDaysBack(
										val === "all" ? "all" : (Number(val) as DaysBack),
									);
								}}
								className="px-3 py-2 text-sm bg-[#101114] border border-[rgba(255,255,255,0.12)] text-[#f3f4f6] rounded-xl focus:outline-none focus:border-[rgba(255,255,255,0.25)] cursor-pointer"
								disabled={syncing}
							>
								<option value={1}>Last day</option>
								<option value={7}>Last 7 days</option>
								<option value={30}>Last 30 days</option>
								<option value={90}>Last 90 days</option>
								<option value="all">All time</option>
							</select>

							<AnimatedButton
								onClick={handleSync}
								disabled={syncing}
								className={SYNC_BUTTON}
							>
								{syncing ? (
									<>
										<Loader2 className="w-4 h-4 animate-spin" />
										Syncing…
									</>
								) : (
									<>
										<RefreshCw className="w-4 h-4" />
										Sync Rides
									</>
								)}
							</AnimatedButton>
						</div>

						<p className="text-xs text-[#9ca1ab]">{syncDescription}</p>

						<div className="pt-2 border-t border-[rgba(255,255,255,0.08)] flex flex-col gap-2">
							<div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
								<div>
									<p className="text-xs font-medium text-[#f3f4f6]">
										Auto-sync new rides
									</p>
									<p className="text-xs text-[#9ca1ab] mt-0.5">
										{webhookRegistered
											? "Active — new rides are imported automatically."
											: webhookIdleText}
									</p>
								</div>
								<AnimatedButton
									onClick={
										webhookRegistered
											? handleUnregisterWebhook
											: handleRegisterWebhook
									}
									disabled={webhookLoading}
									className={WEBHOOK_BUTTON(Boolean(webhookRegistered))}
								>
									{webhookLoading ? (
										<Loader2 className="w-3.5 h-3.5 animate-spin" />
									) : webhookRegistered ? (
										<WebhookOff className="w-3.5 h-3.5" />
									) : (
										<Webhook className="w-3.5 h-3.5" />
									)}
									{webhookRegistered ? "Disable" : "Enable"}
								</AnimatedButton>
							</div>
						</div>

						{children}

						<div className="pt-1 border-t border-[rgba(255,255,255,0.08)]">
							<AnimatedButton
								onClick={handleDisconnect}
								disabled={disconnecting}
								className="flex items-center gap-1.5 text-xs text-[#9ca1ab] hover:text-red-400 transition-colors duration-200 cursor-pointer disabled:opacity-50"
							>
								{disconnecting ? (
									<Loader2 className="w-3 h-3 animate-spin" />
								) : (
									<Link2Off className="w-3 h-3" />
								)}
								{disconnectLabel}
							</AnimatedButton>
						</div>
					</div>
				))}
		</ConnectCard>
	);
}
