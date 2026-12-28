import {
	createContext,
	useCallback,
	useContext,
	useEffect,
	useMemo,
	useState,
} from "react";
import {
	fetchUserSettings,
	updateUserSettings,
	type UserSettingsPatch,
	type UserSettingsResponse,
} from "../lib/api";
import { subscribeProfileChanged } from "./profileStore";
import { createSettingsSync } from "./settingsSync";

interface SettingsContextValue {
	/** The settings as last stored on the server; null until the first load. */
	data: UserSettingsResponse | null;
	loading: boolean;
	/** Why the first load failed. */
	error: Error | null;
	/** Read the settings again. The current values stay visible meanwhile. */
	refresh: () => Promise<void>;
	/** Store a change and publish the resulting settings to every reader. */
	save: (patch: UserSettingsPatch) => Promise<UserSettingsResponse>;
}

const SettingsContext = createContext<SettingsContextValue | null>(null);

export function SettingsProvider({ children }: { children: React.ReactNode }) {
	const [data, setData] = useState<UserSettingsResponse | null>(null);
	const [error, setError] = useState<Error | null>(null);
	const [sync] = useState(() =>
		createSettingsSync(fetchUserSettings, (settings) => {
			setData(settings);
			setError(null);
		}),
	);

	const refresh = useCallback(
		() =>
			sync.load().catch((err) => {
				console.error("Failed to load settings:", err);
				setError(err instanceof Error ? err : new Error(String(err)));
			}),
		[sync],
	);
	const save = useCallback(
		(patch: UserSettingsPatch) => sync.write(() => updateUserSettings(patch)),
		[sync],
	);

	useEffect(() => {
		void refresh();
		// The coach (or another tab) can change the profile and zones.
		return subscribeProfileChanged(() => void refresh());
	}, [refresh]);

	const value = useMemo(
		() => ({
			data,
			loading: data === null && error === null,
			// Once settings are on screen, a failed re-read is not worth a banner.
			error: data === null ? error : null,
			refresh,
			save,
		}),
		[data, error, refresh, save],
	);

	return (
		<SettingsContext.Provider value={value}>
			{children}
		</SettingsContext.Provider>
	);
}

export function useSettings(): SettingsContextValue {
	const ctx = useContext(SettingsContext);
	if (!ctx) {
		throw new Error("useSettings must be used within a SettingsProvider");
	}
	return ctx;
}
