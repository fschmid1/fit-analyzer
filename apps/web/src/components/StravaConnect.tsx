import { useState, useEffect } from "react";
import {
	Loader2,
	Link2,
	Link2Off,
	RefreshCw,
	Webhook,
	WebhookOff,
	ShieldAlert,
} from "lucide-react";
import {
	fetchStravaStatus,
	fetchUserSettings,
	syncStravaActivities,
	disconnectStrava,
	connectStrava,
	registerStravaWebhook,
	unregisterStravaWebhook,
	updateStravaAutoDescription,
	type StravaStatus,
} from "../lib/api";
import type { StravaDescriptionMode } from "@fit-analyzer/shared";
import { AnimatedButton } from "./AnimatedButton";
import { ConnectCard } from "./ConnectCard";
import { SettingsBanner } from "../pages/settings/settingsShared";

interface StravaConnectProps {
	onSynced?: () => void;
}

type DaysBack = 1 | 7 | 30 | 90 | "all";

export function StravaConnect({ onSynced }: StravaConnectProps) {
	const [status, setStatus] = useState<StravaStatus | null>(null);
	const [loading, setLoading] = useState(true);
	const [syncing, setSyncing] = useState(false);
	const [disconnecting, setDisconnecting] = useState(false);
	const [webhookLoading, setWebhookLoading] = useState(false);
	const [webhookRegistered, setWebhookRegistered] = useState<boolean | null>(
		null,
	);
	const [daysBack, setDaysBack] = useState<DaysBack>("all");
	const [descriptionMode, setDescriptionMode] =
		useState<StravaDescriptionMode>("off");
	const [savingDescriptionMode, setSavingDescriptionMode] = useState(false);
	const [notification, setNotification] = useState<{
		type: "success" | "error";
		message: string;
	} | null>(null);

	// Load status on mount + handle redirect params
	useEffect(() => {
		const params = new URLSearchParams(window.location.search);
		const stravaParam = params.get("strava");

		if (stravaParam === "connected") {
			setNotification({
				type: "success",
				message: "Strava connected successfully!",
			});
			// Clean the URL without reloading
			const url = new URL(window.location.href);
			url.searchParams.delete("strava");
			window.history.replaceState({}, "", url.toString());
		} else if (stravaParam === "error") {
			setNotification({
				type: "error",
				message: "Strava authorization failed. Please try again.",
			});
			const url = new URL(window.location.href);
			url.searchParams.delete("strava");
			window.history.replaceState({}, "", url.toString());
		}

		fetchStravaStatus()
			.then(setStatus)
			.finally(() => setLoading(false));

		fetchUserSettings()
			.then((settings) => setDescriptionMode(settings.stravaAutoDescription))
			.catch(() => {
				// The setting is optional chrome; status still works without it.
			});
	}, []);

	const handleReauthorize = () => {
		connectStrava({ reauthorize: true });
	};

	const handleDescriptionModeChange = async (mode: StravaDescriptionMode) => {
		const previous = descriptionMode;
		setDescriptionMode(mode);
		setSavingDescriptionMode(true);
		setNotification(null);
		try {
			const saved = await updateStravaAutoDescription(mode);
			setDescriptionMode(saved);
			setNotification({
				type: "success",
				message:
					saved === "off"
						? "Automatic Strava descriptions turned off."
						: `New rides get a ${saved} description automatically.`,
			});
		} catch (err) {
			setDescriptionMode(previous);
			setNotification({
				type: "error",
				message: (err as Error).message ?? "Failed to save setting.",
			});
		} finally {
			setSavingDescriptionMode(false);
		}
	};

	// Auto-dismiss notifications after 5s
	useEffect(() => {
		if (!notification) return;
		const id = setTimeout(() => setNotification(null), 5000);
		return () => clearTimeout(id);
	}, [notification]);

	const handleConnect = () => {
		connectStrava();
	};

	const handleSync = async () => {
		setSyncing(true);
		setNotification(null);
		try {
			const result = await syncStravaActivities(daysBack);
			const parts: string[] = [];
			if (result.imported > 0) parts.push(`${result.imported} imported`);
			if (result.updated > 0) parts.push(`${result.updated} updated`);
			setNotification({
				type: "success",
				message: parts.length > 0 ? parts.join(", ") : "No new rides found",
			});
			if (result.imported > 0 || result.updated > 0) onSynced?.();
		} catch (err) {
			setNotification({
				type: "error",
				message: (err as Error).message ?? "Sync failed",
			});
		} finally {
			setSyncing(false);
		}
	};

	const handleDisconnect = async () => {
		setDisconnecting(true);
		try {
			await disconnectStrava();
			setStatus({ connected: false });
			setWebhookRegistered(null);
			setNotification({ type: "success", message: "Strava disconnected." });
		} catch {
			setNotification({ type: "error", message: "Failed to disconnect." });
		} finally {
			setDisconnecting(false);
		}
	};

	const handleRegisterWebhook = async () => {
		setWebhookLoading(true);
		setNotification(null);
		try {
			await registerStravaWebhook();
			setWebhookRegistered(true);
			setNotification({
				type: "success",
				message: "Webhook registered — new rides will sync automatically.",
			});
		} catch (err) {
			setNotification({ type: "error", message: (err as Error).message });
		} finally {
			setWebhookLoading(false);
		}
	};

	const handleUnregisterWebhook = async () => {
		setWebhookLoading(true);
		setNotification(null);
		try {
			await unregisterStravaWebhook();
			setWebhookRegistered(false);
			setNotification({ type: "success", message: "Webhook removed." });
		} catch (err) {
			setNotification({ type: "error", message: (err as Error).message });
		} finally {
			setWebhookLoading(false);
		}
	};

	return (
		<ConnectCard
			title="Strava"
			accent="#fc4c02"
			loading={loading}
			connected={status?.connected ?? null}
			statusText={
				loading
					? "Checking connection…"
					: status?.connected
						? `Connected · Athlete #${status.athleteId}`
						: "Not connected"
			}
			icon={
				<svg
					viewBox="0 0 24 24"
					className="w-5 h-5 fill-[#fc4c02]"
					aria-hidden="true"
				>
					<title>Strava</title>
					<path d="M15.387 17.944l-2.089-4.116h-3.065L15.387 24l5.15-10.172h-3.066m-7.008-5.599l2.836 5.598h4.172L10.463 0l-7 13.828h4.169" />
				</svg>
			}
		>
			{notification && <SettingsBanner notification={notification} />}
			{!loading &&
				(!status?.connected ? (
					<AnimatedButton
						onClick={handleConnect}
						className="flex items-center justify-center gap-2 w-full px-4 py-2.5 text-sm font-medium text-white bg-[#fc4c02] hover:bg-[#e04400] rounded-xl transition-colors duration-200 cursor-pointer"
					>
						<Link2 className="w-4 h-4" />
						Connect with Strava
					</AnimatedButton>
				) : (
					<div className="flex flex-col gap-3">
						{/* Sync controls */}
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
								className="flex items-center gap-2 justify-center px-4 py-2 text-sm font-medium text-[#b6d2ff] bg-[#6aa6ff]/10 hover:bg-[#6aa6ff]/20 border border-[#6aa6ff]/20 hover:border-[#6aa6ff]/40 rounded-xl transition-[color,background-color,border-color] duration-200 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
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

						<p className="text-xs text-[#9ca1ab]">
							Syncs Ride, VirtualRide, and EBikeRide activities. Previously
							synced rides are updated with the latest data.
						</p>

						{/* Webhook auto-sync */}
						<div className="pt-2 border-t border-[rgba(255,255,255,0.08)] flex flex-col gap-2">
							<div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
								<div>
									<p className="text-xs font-medium text-[#f3f4f6]">
										Auto-sync new rides
									</p>
									<p className="text-xs text-[#9ca1ab] mt-0.5">
										{webhookRegistered
											? "Active — new rides are imported automatically."
											: "Register a webhook to import rides the moment you save them on Strava."}
									</p>
								</div>
								<AnimatedButton
									onClick={
										webhookRegistered
											? handleUnregisterWebhook
											: handleRegisterWebhook
									}
									disabled={webhookLoading}
									className={`flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg transition-[color,background-color,border-color] duration-200 cursor-pointer disabled:opacity-50 shrink-0 sm:ml-3 ${
										webhookRegistered
											? "text-[#9ca1ab] hover:text-red-400 bg-transparent hover:bg-red-500/10"
											: "text-[#b6d2ff] bg-[#6aa6ff]/10 hover:bg-[#6aa6ff]/20 border border-[#6aa6ff]/20 hover:border-[#6aa6ff]/40"
									}`}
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

						{/* Managed description */}
						<div className="pt-2 border-t border-[rgba(255,255,255,0.08)] flex flex-col gap-2">
							<div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
								<div>
									<p className="text-xs font-medium text-[#f3f4f6]">
										Automatic managed description block
									</p>
									<p className="text-xs text-[#9ca1ab] mt-0.5">
										Writes a short workout block into the Strava description.
										Your own text is never removed.
									</p>
								</div>
								<select
									value={descriptionMode}
									onChange={(e) =>
										void handleDescriptionModeChange(
											e.target.value as StravaDescriptionMode,
										)
									}
									disabled={savingDescriptionMode}
									className="px-3 py-1.5 text-xs bg-[#101114] border border-[rgba(255,255,255,0.12)] text-[#f3f4f6] rounded-lg focus:outline-none focus:border-[rgba(255,255,255,0.25)] cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed shrink-0 sm:ml-3"
								>
									<option value="off">Off</option>
									<option value="compact">Workout label</option>
									<option value="detailed">Label + metrics</option>
								</select>
							</div>

							{status?.canWrite === false && (
								<div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 px-3 py-2 rounded-lg bg-amber-500/10 border border-amber-500/20">
									<div className="flex items-start gap-2">
										<ShieldAlert className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
										<p className="text-xs text-amber-200/90">
											Strava has not granted write access. Reconnect to enable
											descriptions.
										</p>
									</div>
									<AnimatedButton
										onClick={handleReauthorize}
										className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-amber-200 bg-amber-500/10 hover:bg-amber-500/20 border border-amber-500/30 rounded-lg transition-colors duration-200 cursor-pointer shrink-0"
									>
										<Link2 className="w-3.5 h-3.5" />
										Reconnect
									</AnimatedButton>
								</div>
							)}
						</div>

						{/* Disconnect */}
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
								Disconnect Strava
							</AnimatedButton>
						</div>
					</div>
				))}
		</ConnectCard>
	);
}
