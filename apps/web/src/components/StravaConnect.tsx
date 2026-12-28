import { Link2, ShieldAlert } from "lucide-react";
import { useState } from "react";
import type { StravaDescriptionMode } from "@fit-analyzer/shared";
import {
	connectStrava,
	disconnectStrava,
	registerStravaWebhook,
	syncStravaActivities,
	unregisterStravaWebhook,
} from "../lib/api";
import { useSettings } from "../lib/settingsContext";
import { useDraft } from "../lib/useDraft";
import { useIntegration } from "../pages/settings/integrationsStatus";
import { AnimatedButton } from "./AnimatedButton";
import { SyncProviderCard } from "./SyncProviderCard";
import { useSyncConnection } from "./useSyncConnection";

export function StravaConnect({ onSynced }: { onSynced: () => void }) {
	const { status } = useIntegration("strava");
	const { data, save } = useSettings();
	const connection = useSyncConnection({
		provider: "strava",
		providerLabel: "Strava",
		sync: syncStravaActivities,
		disconnect: disconnectStrava,
		registerWebhook: registerStravaWebhook,
		unregisterWebhook: unregisterStravaWebhook,
		onSynced,
	});
	const descriptionMode = useDraft<StravaDescriptionMode>(
		data?.stravaAutoDescription ?? "off",
	);
	const [savingDescriptionMode, setSavingDescriptionMode] = useState(false);

	const handleDescriptionModeChange = (mode: StravaDescriptionMode) => {
		descriptionMode.set(mode);
		setSavingDescriptionMode(true);
		void connection.run("description", async () => {
			try {
				const saved = await save({ stravaAutoDescription: mode });
				return saved.stravaAutoDescription === "off"
					? "Automatic Strava descriptions turned off."
					: `New rides get a ${saved.stravaAutoDescription} description automatically.`;
			} finally {
				// Stored, or rejected: either way the saved value is right again.
				descriptionMode.settle(mode);
				setSavingDescriptionMode(false);
			}
		});
	};

	return (
		<SyncProviderCard
			connection={connection}
			onConnect={() => connectStrava()}
			connectClassName="bg-[#fc4c02] hover:bg-[#e04400]"
			connectLabel="Connect with Strava"
			disconnectLabel="Disconnect Strava"
			syncDescription="Syncs Ride, VirtualRide, and EBikeRide activities. Previously synced rides are updated with the latest data."
			webhookIdleText="Register a webhook to import rides the moment you save them on Strava."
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
						value={descriptionMode.value}
						onChange={(e) =>
							handleDescriptionModeChange(
								e.target.value as StravaDescriptionMode,
							)
						}
						disabled={!data || savingDescriptionMode}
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
							onClick={() => connectStrava({ reauthorize: true })}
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
