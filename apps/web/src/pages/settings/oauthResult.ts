import type { IntegrationId } from "./integrationsStatus";
import type { SettingsNotification } from "./settingsShared";

export interface OAuthResult extends SettingsNotification {
	id: IntegrationId;
	/** The query parameter that carried the result. */
	param: string;
}

const PROVIDERS = [
	{ param: "strava", id: "strava", label: "Strava" },
	{ param: "wahoo", id: "wahoo", label: "Wahoo" },
	{ param: "google", id: "calendar", label: "Google Calendar" },
] as const;

/** Read what a provider's OAuth redirect (`?strava=connected`) reported. */
export function readOAuthResult(search: string): OAuthResult | null {
	const params = new URLSearchParams(search);
	for (const { param, id, label } of PROVIDERS) {
		const value = params.get(param);
		if (value === "connected") {
			return { id, param, type: "success", message: `${label} connected.` };
		}
		if (value === "error") {
			return {
				id,
				param,
				type: "error",
				message: `${label} authorization failed. Please try again.`,
				sticky: true,
			};
		}
	}
	return null;
}
