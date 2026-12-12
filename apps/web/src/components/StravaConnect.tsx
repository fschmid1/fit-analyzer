import { useEffect, useState } from "react";
import { Link2, ShieldAlert } from "lucide-react";
import type { StravaDescriptionMode } from "@fit-analyzer/shared";
import {
	connectStrava,
	disconnectStrava,
	fetchStravaStatus,
	fetchUserSettings,
	registerStravaWebhook,
	syncStravaActivities,
	unregisterStravaWebhook,
	updateStravaAutoDescription,
} from "../lib/api";
import { AnimatedButton } from "./AnimatedButton";
import { SyncProviderCard } from "./SyncProviderCard";
import { useSyncConnection } from "./useSyncConnection";

interface StravaConnectProps {
	onSynced?: () => void;
}

export function StravaConnect({ onSynced }: StravaConnectProps) {
	const connection = useSyncConnection({
		redirectParam: "strava",
		providerLabel: "Strava",
		connect: () => connectStrava(),
		fetchStatus: fetchStravaStatus,
		sync: syncStravaActivities,
		disconnect: disconnectStrava,
		registerWebhook: registerStravaWebhook,
		unregisterWebhook: unregisterStravaWebhook,
		onSynced,
	});
	const [descriptionMode, setDescriptionMode] =
		useState<StravaDescriptionMode>("off");
	const [savingDescriptionMode, setSavingDescriptionMode] = useState(false);

	useEffect(() => {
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
		connection.setNotification(null);
		try {
			const saved = await updateStravaAutoDescription(mode);
			setDescriptionMode(saved);
			connection.setNotification({
				type: "success",
				message:
					saved === "off"
						? "Automatic Strava descriptions turned off."
						: `New rides get a ${saved} description automatically.`,
			});
		} catch (err) {
			setDescriptionMode(previous);
			connection.setNotification({
				type: "error",
				message: (err as Error).message ?? "Failed to save setting.",
			});
		} finally {
			setSavingDescriptionMode(false);
		}
	};

	return (
		<SyncProviderCard
			{...connection}
			title="Strava"
			accent="#fc4c02"
			connectClassName="bg-[#fc4c02] hover:bg-[#e04400]"
			statusText={
				connection.status?.connected
					? `Connected · Athlete #${connection.status.athleteId}`
					: "Not connected"
			}
			connectLabel="Connect with Strava"
			disconnectLabel="Disconnect Strava"
			syncDescription="Syncs Ride, VirtualRide, and EBikeRide activities. Previously synced rides are updated with the latest data."
			webhookIdleText="Register a webhook to import rides the moment you save them on Strava."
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
			<div className="pt-2 border-t border-[rgba(255,255,255,0.08)] flex flex-col gap-2">
				<div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
					<div>
						<p className="text-xs font-medium text-[#f3f4f6]">
							Automatic managed description block
						</p>
						<p className="text-xs text-[#9ca1ab] mt-0.5">
							Writes a short workout block into the Strava description. Your own
							text is never removed.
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

				{connection.status?.canWrite === false && (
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
		</SyncProviderCard>
	);
}
