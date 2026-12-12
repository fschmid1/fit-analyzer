import {
	connectWahoo,
	disconnectWahoo,
	fetchWahooStatus,
	registerWahooWebhook,
	syncWahooActivities,
	unregisterWahooWebhook,
} from "../lib/api";
import { SyncProviderCard } from "./SyncProviderCard";
import { useSyncConnection } from "./useSyncConnection";

interface WahooConnectProps {
	onSynced?: () => void;
}

export function WahooConnect({ onSynced }: WahooConnectProps) {
	const connection = useSyncConnection({
		redirectParam: "wahoo",
		providerLabel: "Wahoo",
		connect: connectWahoo,
		fetchStatus: fetchWahooStatus,
		webhookRegisteredFromStatus: (status) =>
			status.connected ? status.webhookEnabled === true : null,
		sync: syncWahooActivities,
		disconnect: disconnectWahoo,
		registerWebhook: registerWahooWebhook,
		unregisterWebhook: unregisterWahooWebhook,
		onSynced,
	});

	return (
		<SyncProviderCard
			{...connection}
			title="Wahoo"
			accent="#1ba9d5"
			connectClassName="bg-[#1ba9d5] hover:bg-[#1899bf]"
			statusText={
				connection.status?.connected
					? `Connected · User #${connection.status.wahooUserId}`
					: "Not connected"
			}
			connectLabel="Connect with Wahoo"
			disconnectLabel="Disconnect Wahoo"
			syncDescription="Syncs biking workouts (road, indoor, trainer, virtual, e-bike). Previously synced rides are updated with the latest data."
			webhookIdleText="Register a webhook to import rides the moment they sync to the Wahoo cloud."
			icon={
				<svg
					viewBox="0 0 24 24"
					className="w-5 h-5 fill-[#1ba9d5]"
					aria-hidden="true"
				>
					<title>Wahoo</title>
					<path d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm0 18c-4.41 0-8-3.59-8-8s3.59-8 8-8 8 3.59 8 8-3.59 8-8 8zm-3-11.5l-2 5.5-2-5.5h-2l3 7h2l3-7h-2zm8 0h-4v7h2v-2.5h2c1.1 0 2-.9 2-2v-.5c0-1.1-.9-2-2-2zm0 2.5h-2v-1h2v1z" />
				</svg>
			}
		/>
	);
}
