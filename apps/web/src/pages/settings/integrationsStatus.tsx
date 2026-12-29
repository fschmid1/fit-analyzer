import {
	createContext,
	useCallback,
	useContext,
	useEffect,
	useMemo,
	useState,
} from "react";
import type {
	GoogleCalendarStatus,
	HealthSyncStatus,
	IgpsportStatus,
	IntervalsIcuStatus,
} from "@fit-analyzer/shared";
import {
	fetchGoogleCalendarStatus,
	fetchHealthSyncStatus,
	fetchIgpsportStatus,
	fetchIntervalsIcuStatus,
	fetchStravaStatus,
	fetchWahooStatus,
	type StravaStatus,
	type WahooStatus,
} from "../../lib/api";
import { useSettings } from "../../lib/settingsContext";
import { type OAuthResult, readOAuthResult } from "./oauthResult";

export type SettingsDomainId =
	| "strava"
	| "wahoo"
	| "intervalsIcu"
	| "igpsport"
	| "calendar"
	| "appleHealth"
	| "waxed"
	| "profile"
	| "zones"
	| "coachModel"
	| "coachVerbosity"
	| "coachInstructions"
	| "planRefresh"
	| "proactive"
	| "changelog";

export type LedState = "ok" | "attention" | "off" | "unknown";

interface IntegrationStatuses {
	strava: StravaStatus;
	wahoo: WahooStatus;
	intervalsIcu: IntervalsIcuStatus;
	igpsport: IgpsportStatus;
	calendar: GoogleCalendarStatus;
	appleHealth: HealthSyncStatus;
}

export type IntegrationId = keyof IntegrationStatuses;

const LOADERS: {
	[K in IntegrationId]: () => Promise<IntegrationStatuses[K]>;
} = {
	strava: fetchStravaStatus,
	wahoo: fetchWahooStatus,
	intervalsIcu: fetchIntervalsIcuStatus,
	igpsport: fetchIgpsportStatus,
	calendar: fetchGoogleCalendarStatus,
	appleHealth: fetchHealthSyncStatus,
};

type StatusMap = { [K in IntegrationId]?: IntegrationStatuses[K] };

interface IntegrationsStatusValue {
	statuses: StatusMap;
	/** Integrations whose first status request failed, with the reason. */
	errors: Partial<Record<IntegrationId, string>>;
	setStatus: <K extends IntegrationId>(
		id: K,
		next: IntegrationStatuses[K],
	) => void;
	/** What the OAuth provider reported, when the page was opened by its redirect. */
	oauthResult: OAuthResult | null;
}

const IntegrationsStatusContext = createContext<IntegrationsStatusValue | null>(
	null,
);

/**
 * The one source of integration status: the status lights and the cards both
 * read it, and a card publishes every change here.
 */
export function IntegrationsStatusProvider({
	children,
}: {
	children: React.ReactNode;
}) {
	const [statuses, setStatuses] = useState<StatusMap>({});
	const [errors, setErrors] = useState<IntegrationsStatusValue["errors"]>({});
	const [oauthResult] = useState(() => readOAuthResult(window.location.search));

	const setStatus = useCallback<IntegrationsStatusValue["setStatus"]>(
		(id, next) => setStatuses((prev) => ({ ...prev, [id]: next })),
		[],
	);

	useEffect(() => {
		const load = <K extends IntegrationId>(id: K) =>
			LOADERS[id]()
				.then((next) => setStatus(id, next))
				.catch((err) =>
					setErrors((prev) => ({
						...prev,
						[id]: err instanceof Error ? err.message : "Failed to load status",
					})),
				);
		for (const id of Object.keys(LOADERS) as IntegrationId[]) void load(id);
	}, [setStatus]);

	// Drop the redirect parameter so a reload does not announce it again.
	useEffect(() => {
		if (!oauthResult) return;
		const url = new URL(window.location.href);
		url.searchParams.delete(oauthResult.param);
		window.history.replaceState(window.history.state, "", url);
	}, [oauthResult]);

	const value = useMemo(
		() => ({ statuses, errors, setStatus, oauthResult }),
		[statuses, errors, setStatus, oauthResult],
	);

	return (
		<IntegrationsStatusContext.Provider value={value}>
			{children}
		</IntegrationsStatusContext.Provider>
	);
}

export function useIntegrationsStatus(): IntegrationsStatusValue {
	const ctx = useContext(IntegrationsStatusContext);
	if (!ctx) {
		throw new Error(
			"useIntegrationsStatus must be used within IntegrationsStatusProvider",
		);
	}
	return ctx;
}

/** One integration's status for its card. */
export function useIntegration<K extends IntegrationId>(id: K) {
	const { statuses, errors, setStatus } = useIntegrationsStatus();
	const status: IntegrationStatuses[K] | undefined = statuses[id];
	const error = status ? undefined : errors[id];
	return {
		status,
		error,
		loading: !status && !error,
		setStatus: useCallback(
			(next: IntegrationStatuses[K]) => setStatus(id, next),
			[id, setStatus],
		),
	};
}

function led(on: boolean | null | undefined): LedState {
	if (on == null) return "unknown";
	return on ? "ok" : "off";
}

/** The status light of every settings domain. */
export function useDomainLeds(): Record<SettingsDomainId, LedState> {
	const { strava, wahoo, intervalsIcu, igpsport, calendar, appleHealth } =
		useIntegrationsStatus().statuses;
	const { data } = useSettings();
	const profile = data?.athleteProfile;
	return {
		strava: led(strava?.connected),
		wahoo: led(wahoo?.connected),
		intervalsIcu:
			intervalsIcu?.keyValid === false
				? "attention"
				: led(intervalsIcu?.connected),
		igpsport:
			igpsport?.connected && igpsport.lastError
				? "attention"
				: led(igpsport?.connected),
		calendar: led(calendar?.connected),
		appleHealth: led(appleHealth && appleHealth.lastSyncAt != null),
		profile: led(profile && profile.ftp != null && profile.maxHr != null),
		zones: "ok",
		coachModel: led(data && data.coachModel.coachModel != null),
		coachVerbosity: "ok",
		coachInstructions: "ok",
		planRefresh: led(data?.planRefresh.enabled),
		proactive: led(data?.proactive.enabled),
		waxed: led(data?.waxedChainReminder.enabled),
		changelog: "ok",
	};
}
