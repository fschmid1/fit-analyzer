import {
	connectWahoo,
	disconnectWahoo,
	registerWahooWebhook,
	syncWahooActivities,
	unregisterWahooWebhook,
} from "../lib/api";
import { useIntegration } from "../pages/settings/integrationsStatus";
import { SyncProviderCard } from "./SyncProviderCard";
import { useSyncConnection } from "./useSyncConnection";

export function WahooConnect({ onSynced }: { onSynced: () => void }) {
	const { status } = useIntegration("wahoo");
	const connection = useSyncConnection({
		provider: "wahoo",
		providerLabel: "Wahoo",
		webhookEnabled: status?.webhookEnabled,
		sync: syncWahooActivities,
		disconnect: disconnectWahoo,
		registerWebhook: registerWahooWebhook,
		unregisterWebhook: unregisterWahooWebhook,
		onSynced,
	});

	return (
		<SyncProviderCard
			connection={connection}
			onConnect={connectWahoo}
			connectClassName="bg-[#1ba9d5] hover:bg-[#1899bf]"
			connectLabel="Connect with Wahoo"
			disconnectLabel="Disconnect Wahoo"
			syncDescription="Syncs biking workouts (road, indoor, trainer, virtual, e-bike). Previously synced rides are updated with the latest data."
			webhookIdleText="Register a webhook to import rides the moment they sync to the Wahoo cloud."
		/>
	);
}
