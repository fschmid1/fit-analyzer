import { Activity, ChevronRight } from "lucide-react";
import {
	COACH_VERBOSITY_LABELS,
	DEFAULT_COACH_VERBOSITY,
} from "@fit-analyzer/shared";
import { parseUtc } from "../../lib/formatters";
import { useSettings } from "../../lib/settingsContext";
import { SETTINGS_DOMAINS, SETTINGS_GROUPS } from "./domains";
import {
	type LedState,
	type SettingsDomainId,
	useDomainLeds,
	useIntegrationsStatus,
} from "./integrationsStatus";

function Led({ state }: { state: LedState }) {
	const color =
		state === "ok"
			? "bg-emerald-400 shadow-[0_0_6px_rgba(52,211,153,0.7)]"
			: state === "attention"
				? "bg-amber-400 shadow-[0_0_6px_rgba(251,191,36,0.7)]"
				: "bg-[#272a31]";
	return (
		<span
			aria-hidden="true"
			className={`inline-block w-2 h-2 rounded-full shrink-0 ${color} transition-colors`}
		/>
	);
}

function LedLabel({ state }: { state: LedState }) {
	if (state === "ok")
		return <span className="text-emerald-400">Connected</span>;
	if (state === "attention")
		return <span className="text-amber-400">Action needed</span>;
	if (state === "off") return <span className="text-[#6f747e]">Off</span>;
	return <span className="text-[#484c55]">…</span>;
}

/** Shorter names for the narrow rail; the pane uses the domain's full name. */
const RAIL_NAMES: Partial<Record<SettingsDomainId, string>> = {
	calendar: "Calendar",
	hae: "Health export",
	zones: "Zones",
	waxed: "Chain reminder",
	changelog: "History",
};

/** The one-line detail under each rail entry. */
function useDomainDetails(): Record<SettingsDomainId, string> {
	const { strava, wahoo, intervalsIcu, igpsport, calendar, hae } =
		useIntegrationsStatus().statuses;
	const { data } = useSettings();
	const waxed = data?.waxedChainReminder;
	const profile = data?.athleteProfile;
	const hasGoal =
		profile?.goalEventName ||
		profile?.goalEventDate ||
		profile?.goalDescription;
	return {
		strava: strava?.connected
			? `Athlete #${strava.athleteId ?? "?"}`
			: "Not connected",
		wahoo: wahoo?.connected
			? `User #${wahoo.wahooUserId ?? "?"}`
			: "Not connected",
		intervalsIcu: intervalsIcu?.connected
			? intervalsIcu.athleteName ||
				(intervalsIcu.keyValid === false ? "Key rejected" : "Connected")
			: "Not connected",
		igpsport: igpsport?.connected
			? igpsport.credentialsValid === false
				? "Sign-in rejected"
				: (igpsport.username ?? "Connected")
			: "Not connected",
		calendar: calendar?.connected
			? (calendar.timezone ?? "Connected")
			: "Not connected",
		openwearables: data?.openwearables.owUserId ? "User ID set" : "No user ID",
		hae: hae?.lastSyncAt
			? parseUtc(hae.lastSyncAt).toLocaleString(undefined, {
					month: "short",
					day: "numeric",
					hour: "2-digit",
					minute: "2-digit",
				})
			: "No sync yet",
		profile:
			profile?.ftp != null
				? `${profile.ftp} W${hasGoal ? " · goal set" : ""}`
				: "FTP missing",
		zones: "Power + HR",
		coachModel: data?.coachModel.coachModel ?? "Default model",
		coachVerbosity:
			COACH_VERBOSITY_LABELS[data?.coachVerbosity ?? DEFAULT_COACH_VERBOSITY],
		coachInstructions: data?.coachInstructions
			? "Custom instructions set"
			: "None set",
		planRefresh: data?.planRefresh.enabled
			? (data.planRefresh.refreshedWeek ?? "Enabled")
			: "Disabled",
		proactive: data?.proactive.enabled
			? `Max ${data.proactive.maxPushesPerDay}/day`
			: "Disabled",
		waxed: waxed?.enabled ? `Every ${waxed.thresholdKm} km` : "Disabled",
		changelog: "Last 10 edits",
	};
}

/** The wide layout's navigation: every domain with its status light. */
export function SettingsRail({
	active,
	onSelect,
}: {
	active: SettingsDomainId;
	onSelect: (id: SettingsDomainId) => void;
}) {
	const leds = useDomainLeds();
	const details = useDomainDetails();

	return (
		<nav
			aria-label="Settings sections"
			className="w-60 shrink-0 sticky top-2 rounded-2xl border border-[rgba(255,255,255,0.10)] bg-[#1a1b20]/80 overflow-hidden"
		>
			<div className="px-4 pt-4 pb-2 flex items-center gap-2">
				<Activity className="w-3.5 h-3.5 text-[#6aa6ff]" aria-hidden="true" />
				<span className="text-[10px] uppercase tracking-[0.18em] text-[#8a8f99]">
					System status
				</span>
			</div>
			{SETTINGS_GROUPS.map((group) => (
				<div key={group} className="pb-1">
					<p className="px-4 py-1.5 text-[10px] font-semibold uppercase tracking-[0.16em] text-[#484c55]">
						{group}
					</p>
					{SETTINGS_DOMAINS.filter((d) => d.group === group).map((d) => {
						const { id } = d;
						const selected = id === active;
						return (
							<button
								key={id}
								type="button"
								onClick={() => onSelect(id)}
								aria-current={selected ? "page" : undefined}
								className={`w-full flex items-center gap-3 px-4 py-2 text-left transition-colors cursor-pointer ${
									selected
										? "bg-[#6aa6ff]/10 text-[#f3f4f6]"
										: "text-[#9ca1ab] hover:bg-[#6aa6ff]/5"
								}`}
							>
								<Led state={leds[id]} />
								<span className="min-w-0 flex-1">
									<span className="block text-sm font-medium truncate">
										{RAIL_NAMES[id] ?? d.name}
									</span>
									<span className="block text-[10px] font-mono text-[#484c55] truncate">
										{details[id]}
									</span>
								</span>
								{selected && (
									<ChevronRight
										className="w-3.5 h-3.5 text-[#6aa6ff] shrink-0"
										aria-hidden="true"
									/>
								)}
							</button>
						);
					})}
				</div>
			))}
		</nav>
	);
}

/** Title and status of the domain the wide layout shows. */
export function SettingsPaneHeader({ active }: { active: SettingsDomainId }) {
	const leds = useDomainLeds();
	const domain = SETTINGS_DOMAINS.find((d) => d.id === active);

	return (
		<header className="flex items-center gap-3 mb-4">
			<span className="font-mono text-[10px] uppercase tracking-[0.2em] text-[#6aa6ff] border border-[rgba(255,255,255,0.16)] rounded px-1.5 py-0.5">
				{domain?.group ?? "Settings"}
			</span>
			<h3 className="text-lg font-semibold text-[#f3f4f6]">{domain?.name}</h3>
			{domain?.group === "Integrations" && (
				<span className="ml-auto text-xs">
					<LedLabel state={leds[active]} />
				</span>
			)}
		</header>
	);
}
