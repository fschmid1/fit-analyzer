import { useEffect, useState } from "react";

export type DaysBack = 1 | 7 | 30 | 90 | "all";

export interface SyncResult {
	imported: number;
	updated: number;
	skipped?: number;
}

interface SyncConnectionOptions<TStatus extends { connected: boolean }> {
	redirectParam: string;
	providerLabel: string;
	connect: () => void;
	fetchStatus: () => Promise<TStatus>;
	statusFromResponse?: (status: TStatus) => TStatus;
	webhookRegisteredFromStatus?: (status: TStatus) => boolean | null;
	sync: (daysBack: DaysBack) => Promise<SyncResult>;
	disconnect: () => Promise<void>;
	registerWebhook: () => Promise<unknown>;
	unregisterWebhook: () => Promise<void>;
	onSynced?: () => void;
}

export interface SyncConnectionState<TStatus extends { connected: boolean }> {
	status: TStatus | null;
	loading: boolean;
	syncing: boolean;
	disconnecting: boolean;
	webhookLoading: boolean;
	webhookRegistered: boolean | null;
	daysBack: DaysBack;
	notification: { type: "success" | "error"; message: string } | null;
	setNotification: (
		notification: { type: "success" | "error"; message: string } | null,
	) => void;
	setDaysBack: (days: DaysBack) => void;
	handleConnect: () => void;
	handleSync: () => Promise<void>;
	handleDisconnect: () => Promise<void>;
	handleRegisterWebhook: () => Promise<void>;
	handleUnregisterWebhook: () => Promise<void>;
}

function consumeRedirect(param: string, label: string) {
	const params = new URLSearchParams(window.location.search);
	const value = params.get(param);
	if (value !== "connected" && value !== "error") return null;
	const url = new URL(window.location.href);
	url.searchParams.delete(param);
	window.history.replaceState({}, "", url.toString());
	return {
		type: value === "connected" ? ("success" as const) : ("error" as const),
		message:
			value === "connected"
				? `${label} connected successfully!`
				: `${label} authorization failed. Please try again.`,
	};
}

/**
 * Shared state machine for the Strava and Wahoo settings panels: status load,
 * redirect flash, sync, webhook toggle and disconnect. The panels only differ
 * in labels, icons and which API functions they call.
 */
export function useSyncConnection<TStatus extends { connected: boolean }>(
	options: SyncConnectionOptions<TStatus>,
): SyncConnectionState<TStatus> {
	const [status, setStatus] = useState<TStatus | null>(null);
	const [loading, setLoading] = useState(true);
	const [syncing, setSyncing] = useState(false);
	const [disconnecting, setDisconnecting] = useState(false);
	const [webhookLoading, setWebhookLoading] = useState(false);
	const [webhookRegistered, setWebhookRegistered] = useState<boolean | null>(
		null,
	);
	const [daysBack, setDaysBack] = useState<DaysBack>("all");
	const [notification, setNotification] = useState<{
		type: "success" | "error";
		message: string;
	} | null>(null);

	// Providers are static config passed once at mount.
	// biome-ignore lint/correctness/useExhaustiveDependencies: mount-only load
	useEffect(() => {
		const flash = consumeRedirect(options.redirectParam, options.providerLabel);
		if (flash) setNotification(flash);

		options
			.fetchStatus()
			.then((next) => {
				setStatus(options.statusFromResponse?.(next) ?? next);
				if (options.webhookRegisteredFromStatus) {
					setWebhookRegistered(options.webhookRegisteredFromStatus(next));
				}
			})
			.finally(() => setLoading(false));
	}, []);

	useEffect(() => {
		if (!notification) return;
		const id = setTimeout(() => setNotification(null), 5000);
		return () => clearTimeout(id);
	}, [notification]);

	const handleSync = async () => {
		setSyncing(true);
		setNotification(null);
		try {
			const result = await options.sync(daysBack);
			const parts: string[] = [];
			if (result.imported > 0) parts.push(`${result.imported} imported`);
			if (result.updated > 0) parts.push(`${result.updated} updated`);
			if (result.skipped && result.skipped > 0)
				parts.push(`${result.skipped} skipped`);
			setNotification({
				type: "success",
				message: parts.length > 0 ? parts.join(", ") : "No new rides found",
			});
			if (result.imported > 0 || result.updated > 0) options.onSynced?.();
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
			await options.disconnect();
			setStatus({ connected: false } as TStatus);
			setWebhookRegistered(null);
			setNotification({
				type: "success",
				message: `${options.providerLabel} disconnected.`,
			});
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
			await options.registerWebhook();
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
			await options.unregisterWebhook();
			setWebhookRegistered(false);
			setNotification({ type: "success", message: "Webhook removed." });
		} catch (err) {
			setNotification({ type: "error", message: (err as Error).message });
		} finally {
			setWebhookLoading(false);
		}
	};

	return {
		status,
		loading,
		syncing,
		disconnecting,
		webhookLoading,
		webhookRegistered,
		daysBack,
		notification,
		setNotification,
		setDaysBack,
		handleConnect: options.connect,
		handleSync,
		handleDisconnect,
		handleRegisterWebhook,
		handleUnregisterWebhook,
	};
}
