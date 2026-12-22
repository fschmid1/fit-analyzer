import { useEffect, useState } from "react";
import { AlertCircle, CalendarClock, CheckCircle2 } from "lucide-react";
import type { PlanRefreshSettings } from "@fit-analyzer/shared";
import {
	fetchGoogleCalendarStatus,
	fetchIntervalsIcuStatus,
	updatePlanRefreshSettings,
} from "../lib/api";
import { useSettings } from "../lib/settingsContext";
import { NtfyTopicField } from "./NtfyTopicField";
import { SettingsCard } from "./SettingsCard";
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

export function PlanRefreshSettingsCard() {
	const { data, loading, error, refresh } = useSettings();
	const [settings, setSettings] = useState<PlanRefreshSettings | null>(null);
	const [enabled, setEnabled] = useState(false);
	const [targetConnected, setTargetConnected] = useState<boolean | null>(null);
	const [notification, setNotification] = useState<{
		type: "success" | "error";
		message: string;
	} | null>(null);

	useEffect(() => {
		if (!data) return;
		setSettings(data.planRefresh);
		setEnabled(data.planRefresh.enabled);
	}, [data]);

	useEffect(() => {
		// A plan target is either intervals.icu or the Training calendar; the
		// weekly refresh works with whichever is connected (ADR-0005).
		Promise.allSettled([
			fetchIntervalsIcuStatus(),
			fetchGoogleCalendarStatus(),
		]).then(([icu, google]) => {
			const icuConnected =
				icu.status === "fulfilled" &&
				icu.value.connected &&
				icu.value.keyValid !== false;
			const googleConnected =
				google.status === "fulfilled" && google.value.connected;
			setTargetConnected(icuConnected || googleConnected);
		});
	}, []);

	useEffect(() => {
		if (!notification) return;
		const id = window.setTimeout(() => setNotification(null), 5000);
		return () => window.clearTimeout(id);
	}, [notification]);

	const handleToggle = async (next: boolean) => {
		setNotification(null);
		try {
			const updated = await updatePlanRefreshSettings({ enabled: next });
			setSettings(updated);
			setEnabled(updated.enabled);
			setNotification({
				type: "success",
				message: next
					? "Weekly plan refresh enabled."
					: "Weekly plan refresh disabled.",
			});
		} catch (err) {
			setEnabled(!next); // revert optimistic toggle
			setNotification({
				type: "error",
				message: err instanceof Error ? err.message : "Failed to save setting",
			});
		}
	};

	const canEnable = targetConnected === true;
	const toggleDisabled =
		loading || targetConnected === null || (!enabled && !canEnable);

	return (
		<div className="flex flex-col gap-4">
			{error && (
				<div className="flex items-center gap-3 px-4 py-3 rounded-xl text-sm font-medium bg-red-500/10 border border-red-500/20 text-red-400">
					<AlertCircle className="w-4 h-4 shrink-0" />
					{error.message}
				</div>
			)}
			{notification?.type === "success" && (
				<div className="flex items-center gap-3 px-4 py-3 rounded-xl text-sm font-medium bg-emerald-500/10 border border-emerald-500/20 text-emerald-400">
					<CheckCircle2 className="w-4 h-4 shrink-0" />
					{notification.message}
				</div>
			)}
			{notification?.type === "error" && !error && (
				<div className="flex items-center gap-3 px-4 py-3 rounded-xl text-sm font-medium bg-red-500/10 border border-red-500/20 text-red-400">
					<AlertCircle className="w-4 h-4 shrink-0" />
					{notification.message}
				</div>
			)}

			<SettingsCard
				icon={<CalendarClock className="w-5 h-5 text-[#6aa6ff]" />}
				title="Weekly plan refresh"
				subtitle="Refresh the coach's training plan every week on Sunday evening, and notify you when a new plan lands."
				loading={loading}
			>
				{!loading && (
					<>
						<SettingsToggle
							label="Enable weekly refresh"
							description={
								targetConnected === false
									? "Connect intervals.icu or a Training calendar first."
									: "Runs automatically each Sunday evening in your training timezone."
							}
							checked={enabled}
							disabled={toggleDisabled}
							onChange={(next) => void handleToggle(next)}
						/>

						<NtfyTopicField
							topic={data?.waxedChainReminder.ntfyTopic ?? ""}
							onNotify={setNotification}
							onSaved={refresh}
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
					</>
				)}
			</SettingsCard>
		</div>
	);
}
