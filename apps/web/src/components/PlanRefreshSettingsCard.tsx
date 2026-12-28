import { BellRing } from "lucide-react";
import type { PlanRefreshSettings } from "@fit-analyzer/shared";
import { useSettings } from "../lib/settingsContext";
import { useDraft } from "../lib/useDraft";
import { useIntegration } from "../pages/settings/integrationsStatus";
import {
	SaveButton,
	SettingsSection,
	Switch,
	useSettingsAction,
} from "../pages/settings/settingsShared";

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
	const ntfyTopic = useDraft(data?.waxedChainReminder.ntfyTopic ?? "");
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

	const handleTopicSave = () =>
		run("topic", async () => {
			await save({ ntfyTopic: ntfyTopic.value });
			ntfyTopic.settle(ntfyTopic.value);
			return "Notification topic updated.";
		});

	return (
		<SettingsSection
			loading={loading}
			error={error?.message}
			notification={notification}
		>
			<div className="flex items-center justify-between gap-4 rounded-xl border border-[rgba(255,255,255,0.09)] bg-[#101114]/70 px-4 py-3">
				<div id="plan-refresh-label">
					<p className="text-sm font-medium text-[#f3f4f6]">
						Enable weekly refresh
					</p>
					<p className="text-xs text-[#9ca1ab] mt-0.5">
						{targetConnected === false
							? "Connect intervals.icu or a Training calendar first."
							: "Runs automatically each Sunday evening in your training timezone."}
					</p>
				</div>
				<Switch
					checked={enabled}
					onChange={handleToggle}
					labelledBy="plan-refresh-label"
					disabled={
						isRunning("toggle") || (!enabled && targetConnected !== true)
					}
				/>
			</div>

			<label className="flex flex-col gap-1.5">
				<span className="text-xs font-medium text-[#d5d8de] flex items-center gap-1.5">
					<BellRing className="w-3.5 h-3.5 text-amber-300" />
					ntfy topic
				</span>
				<div className="flex items-center gap-2">
					<input
						type="text"
						value={ntfyTopic.value}
						onChange={(event) => ntfyTopic.set(event.target.value)}
						placeholder="training-plan"
						className="flex-1 px-3 py-2 text-sm bg-[#101114] border border-[rgba(255,255,255,0.12)] text-[#f3f4f6] rounded-xl focus:outline-none focus:border-[rgba(255,255,255,0.25)]"
					/>
					<SaveButton onClick={handleTopicSave} saving={isRunning("topic")} />
				</div>
				<span className="text-xs text-[#9ca1ab]">
					Shared with waxed-chain reminders — one topic per user.
				</span>
			</label>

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
