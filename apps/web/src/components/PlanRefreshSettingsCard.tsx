import type { PlanRefreshSettings } from "@fit-analyzer/shared";
import { useSettings } from "../lib/settingsContext";
import { useDraft } from "../lib/useDraft";
import { useIntegration } from "../pages/settings/integrationsStatus";
import {
	SettingsSection,
	useSettingsAction,
} from "../pages/settings/settingsShared";
import { NtfyTopicField } from "./NtfyTopicField";
import { SettingsToggle } from "./SettingsToggle";

/** Human-readable label for a Refresh watermark status. */
function statusLabel(settings: PlanRefreshSettings): string {
	switch (settings.lastStatus) {
		case "success":
			return settings.refreshedAt
				? `Last refresh succeeded ${new Date(settings.refreshedAt).toLocaleString()}`
				: "Last refresh succeeded";
		case "error":
			return settings.lastError
				? `Last refresh failed: ${settings.lastError}`
				: "Last refresh failed";
		default:
			return "No refresh has run yet";
	}
}

/**
 * Whether the weekly refresh has a plan target: intervals.icu or the Training
 * calendar, whichever is connected (ADR-0005). Null while that is unknown.
 */
function usePlanTargetConnected(): boolean | null {
	const icu = useIntegration("intervalsIcu");
	const calendar = useIntegration("calendar");
	if (icu.status?.connected && icu.status.keyValid !== false) return true;
	if (calendar.status?.connected) return true;
	return icu.loading || calendar.loading ? null : false;
}

export function PlanRefreshSettingsCard() {
	const { data, loading, error, save } = useSettings();
	const settings = data?.planRefresh;
	const enabledDraft = useDraft(settings?.enabled ?? false);
	const enabled = enabledDraft.value;
	const targetConnected = usePlanTargetConnected();
	const { notification, run, isRunning } = useSettingsAction();

	const handleToggle = (next: boolean) => {
		enabledDraft.set(next);
		void run("toggle", async () => {
			try {
				await save({ planRefreshEnabled: next });
			} finally {
				// Stored, or rejected: either way the saved value is right again.
				enabledDraft.settle(next);
			}
			return next
				? "Weekly plan refresh enabled."
				: "Weekly plan refresh disabled.";
		});
	};

	return (
		<SettingsSection
			loading={loading}
			error={error?.message}
			notification={notification}
		>
			<SettingsToggle
				label="Enable weekly refresh"
				description={
					targetConnected === false
						? "Connect intervals.icu or a Training calendar first."
						: "Runs automatically each Sunday evening in your training timezone."
				}
				checked={enabled}
				onChange={handleToggle}
				disabled={isRunning("toggle") || (!enabled && targetConnected !== true)}
			/>

			<NtfyTopicField
				run={run}
				saving={isRunning("topic")}
				helperText="Shared with waxed-chain reminders and proactive coach check-ins — one topic per user."
			/>

			{settings && (
				<div className="rounded-xl border border-[rgba(255,255,255,0.09)] bg-[#101114]/70 px-4 py-3 text-xs text-[#9ca1ab] flex flex-col gap-1">
					<p>
						{settings.refreshedWeek
							? `Last refreshed week: ${settings.refreshedWeek}.`
							: "No week refreshed yet."}
					</p>
					<p
						className={
							settings.lastStatus === "error" ? "text-red-400" : undefined
						}
					>
						{statusLabel(settings)}
					</p>
				</div>
			)}
		</SettingsSection>
	);
}
