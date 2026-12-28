import { useState } from "react";
import type { SyncResult } from "../lib/api";
import { describeSyncResult } from "../lib/syncMessage";
import { useIntegration } from "../pages/settings/integrationsStatus";
import { useSettingsAction } from "../pages/settings/settingsShared";

export type DaysBack = 1 | 7 | 30 | 90 | "all";

interface SyncConnectionOptions {
	provider: "strava" | "wahoo";
	providerLabel: string;
	/** Whether the status reports an active webhook; omit when it cannot tell. */
	webhookEnabled?: boolean | null;
	sync: (daysBack: DaysBack) => Promise<SyncResult>;
	disconnect: () => Promise<void>;
	registerWebhook: () => Promise<unknown>;
	unregisterWebhook: () => Promise<void>;
	onSynced: () => void;
}

/**
 * Shared behaviour of the Strava and Wahoo settings panels: sync, webhook
 * toggle and disconnect. The panels only differ in labels and in which API
 * functions they call.
 */
export function useSyncConnection(options: SyncConnectionOptions) {
	const { status, loading, error, setStatus } = useIntegration(
		options.provider,
	);
	const { notification, run, isRunning } = useSettingsAction();
	const [daysBack, setDaysBack] = useState<DaysBack>("all");
	const [webhookChange, setWebhookChange] = useState<boolean | null>(null);

	const handleSync = () =>
		run("sync", async () => {
			const result = await options.sync(daysBack);
			if (result.imported > 0 || result.updated > 0) options.onSynced();
			return describeSyncResult(result);
		});

	const handleDisconnect = () =>
		run("disconnect", async () => {
			await options.disconnect();
			setStatus({ connected: false });
			setWebhookChange(null);
			return `${options.providerLabel} disconnected.`;
		});

	const handleSetWebhook = (enabled: boolean) =>
		run("webhook", async () => {
			await (enabled ? options.registerWebhook() : options.unregisterWebhook());
			setWebhookChange(enabled);
			return enabled
				? "Webhook registered — new rides will sync automatically."
				: "Webhook removed.";
		});

	return {
		connected: status?.connected ?? false,
		loading,
		error,
		notification,
		run,
		syncing: isRunning("sync"),
		disconnecting: isRunning("disconnect"),
		webhookLoading: isRunning("webhook"),
		webhookRegistered: webhookChange ?? options.webhookEnabled ?? false,
		daysBack,
		setDaysBack,
		handleSync,
		handleDisconnect,
		handleSetWebhook,
	};
}

export type SyncConnectionState = ReturnType<typeof useSyncConnection>;
