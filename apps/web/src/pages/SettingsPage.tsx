import { useEffect } from "react";
import { AthleteProfileSettings } from "../components/AthleteProfileSettings";
import { CoachInstructionsSettings } from "../components/CoachInstructionsSettings";
import { CoachModelSettings } from "../components/CoachModelSettings";
import { CoachVerbositySettings } from "../components/CoachVerbositySettings";
import { GoogleCalendarConnect } from "../components/GoogleCalendarConnect";
import { HealthAutoExportSettings } from "../components/HealthAutoExportSettings";
import { IntervalsIcuConnect } from "../components/IntervalsIcuConnect";
import { OpenwearablesSettings } from "../components/OpenwearablesSettings";
import { PlanRefreshSettingsCard } from "../components/PlanRefreshSettingsCard";
import { ProactiveCoachSettings } from "../components/ProactiveCoachSettings";
import { ProfileChangelogCard } from "../components/ProfileChangelogCard";
import { StravaConnect } from "../components/StravaConnect";
import { WahooConnect } from "../components/WahooConnect";
import { WaxedChainReminderSettings } from "../components/WaxedChainReminderSettings";
import { ZoneOverrideSettings } from "../components/ZoneOverrideSettings";
import { useSettings } from "../lib/settingsContext";
import { useMediaQuery } from "../lib/useMediaQuery";
import { BoardVariant } from "./settings/BoardVariant";
import { HeadUnitVariant } from "./settings/HeadUnitVariant";
import {
	IntegrationsStatusProvider,
	type SettingsDomainId,
	useIntegrationsStatus,
} from "./settings/integrationsStatus";
import { SettingsBanner, useAutoNotification } from "./settings/settingsShared";

interface SettingsPageProps {
	/** Called after a sync changed the ride list. */
	onActivitiesChanged: () => void;
}

/** Map a settings domain id to its control body. */
function DomainBody({
	id,
	onSynced,
}: {
	id: SettingsDomainId;
	onSynced: () => void;
}) {
	switch (id) {
		case "strava":
			return <StravaConnect onSynced={onSynced} />;
		case "wahoo":
			return <WahooConnect onSynced={onSynced} />;
		case "intervalsIcu":
			return <IntervalsIcuConnect onSynced={onSynced} />;
		case "calendar":
			return <GoogleCalendarConnect />;
		case "openwearables":
			return <OpenwearablesSettings />;
		case "hae":
			return <HealthAutoExportSettings />;
		case "profile":
			return <AthleteProfileSettings />;
		case "zones":
			return <ZoneOverrideSettings />;
		case "coachModel":
			return <CoachModelSettings />;
		case "coachVerbosity":
			return <CoachVerbositySettings />;
		case "coachInstructions":
			return <CoachInstructionsSettings />;
		case "planRefresh":
			return <PlanRefreshSettingsCard />;
		case "proactive":
			return <ProactiveCoachSettings />;
		case "waxed":
			return <WaxedChainReminderSettings />;
		case "changelog":
			return <ProfileChangelogCard />;
	}
}

function SettingsPageInner({ onActivitiesChanged }: SettingsPageProps) {
	const isWide = useMediaQuery("(min-width: 80rem)");
	const { oauthResult } = useIntegrationsStatus();
	const [notification, setNotification] = useAutoNotification();
	const { refresh } = useSettings();

	useEffect(() => setNotification(oauthResult), [oauthResult, setNotification]);

	// Trainer chat and other tabs change settings too (favorite models, the
	// profile), so start from what is stored now.
	useEffect(() => {
		void refresh();
	}, [refresh]);

	// Wide screens get the rail and one pane, narrow ones expandable rows.
	const Layout = isWide ? HeadUnitVariant : BoardVariant;

	return (
		<div className="flex-1 overflow-y-auto p-3 animate-[fadeIn_0.4s_ease-out]">
			<div className="max-w-full mx-2 sm:mx-4 lg:mx-6">
				<h2 className="text-2xl font-bold text-[#f3f4f6] mb-1">Settings</h2>
				<p className="text-sm text-[#9ca1ab] mb-3">
					Manage integrations and preferences
				</p>
				{notification && (
					<div className="mb-3">
						<SettingsBanner notification={notification} />
					</div>
				)}
				<Layout
					initialDomain={oauthResult?.id ?? "profile"}
					renderDomain={(id) => (
						<DomainBody id={id} onSynced={onActivitiesChanged} />
					)}
				/>
			</div>
		</div>
	);
}

export function SettingsPage(props: SettingsPageProps) {
	return (
		<IntegrationsStatusProvider>
			<SettingsPageInner {...props} />
		</IntegrationsStatusProvider>
	);
}
