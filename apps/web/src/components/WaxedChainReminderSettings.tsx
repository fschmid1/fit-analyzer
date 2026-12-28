import { Loader2 } from "lucide-react";
import type { WaxedChainReminderSettings as WaxedChainReminderSettingsData } from "@fit-analyzer/shared";
import {
	resetWaxedChainReminderProgress,
	sendWaxedChainReminderTest,
} from "../lib/api";
import { useSettings } from "../lib/settingsContext";
import { useDraft } from "../lib/useDraft";
import {
	SaveButton,
	SettingsSection,
	Switch,
	useSettingsAction,
} from "../pages/settings/settingsShared";
import { AnimatedButton } from "./AnimatedButton";

function formatLastNotifiedAt(value: string | null): string {
	if (!value) return "No reminder sent yet";
	const date = new Date(value);
	if (Number.isNaN(date.getTime())) return "No reminder sent yet";
	return `Last reminder sent ${date.toLocaleString()}`;
}

export function WaxedChainReminderSettings() {
	const { data, loading, error } = useSettings();
	return (
		<SettingsSection loading={loading} error={error?.message}>
			{data && <WaxedChainReminderForm settings={data.waxedChainReminder} />}
		</SettingsSection>
	);
}

function WaxedChainReminderForm({
	settings,
}: {
	settings: WaxedChainReminderSettingsData;
}) {
	const { save, refresh } = useSettings();
	const enabled = useDraft(settings.enabled);
	const thresholdKm = useDraft(String(settings.thresholdKm));
	const ntfyTopic = useDraft(settings.ntfyTopic);
	const { notification, run, isRunning, busy } = useSettingsAction();

	const thresholdValue = Number(thresholdKm.value);
	const isThresholdValid =
		Number.isFinite(thresholdValue) && thresholdValue > 0;

	const handleSave = () =>
		run("save", async () => {
			await save({
				enabled: enabled.value,
				thresholdKm: thresholdValue,
				ntfyTopic: ntfyTopic.value,
			});
			enabled.settle(enabled.value);
			thresholdKm.settle(thresholdKm.value);
			ntfyTopic.settle(ntfyTopic.value);
			return "Waxed chain reminders updated.";
		});

	const handleReset = () =>
		run("reset", async () => {
			await resetWaxedChainReminderProgress();
			await refresh();
			return "Waxed chain reminder progress reset.";
		});

	const handleSendTest = () =>
		run("test", async () => {
			await sendWaxedChainReminderTest();
			return "Test notification sent.";
		});

	return (
		<SettingsSection notification={notification}>
			<div className="flex items-center justify-between gap-4 rounded-xl border border-[rgba(255,255,255,0.09)] bg-[#101114]/70 px-4 py-3">
				<div id="waxed-chain-reminders-label">
					<p className="text-sm font-medium text-[#f3f4f6]">Enable reminders</p>
					<p className="text-xs text-[#9ca1ab] mt-0.5">
						Track distance from newly imported or uploaded activities.
					</p>
				</div>
				<Switch
					checked={enabled.value}
					onChange={enabled.set}
					labelledBy="waxed-chain-reminders-label"
				/>
			</div>

			<div className="grid gap-3 sm:grid-cols-2">
				<label className="flex flex-col gap-1.5">
					<span className="text-xs font-medium text-[#d5d8de]">
						Reminder after km
					</span>
					<input
						type="number"
						min="1"
						step="1"
						value={thresholdKm.value}
						onChange={(event) => thresholdKm.set(event.target.value)}
						className="px-3 py-2 text-sm bg-[#101114] border border-[rgba(255,255,255,0.12)] text-[#f3f4f6] rounded-xl focus:outline-none focus:border-[rgba(255,255,255,0.25)]"
					/>
				</label>

				<label className="flex flex-col gap-1.5">
					<span className="text-xs font-medium text-[#d5d8de]">
						`ntfy` topic
					</span>
					<input
						type="text"
						value={ntfyTopic.value}
						onChange={(event) => ntfyTopic.set(event.target.value)}
						placeholder="bike-maintenance"
						className="px-3 py-2 text-sm bg-[#101114] border border-[rgba(255,255,255,0.12)] text-[#f3f4f6] rounded-xl focus:outline-none focus:border-[rgba(255,255,255,0.25)]"
					/>
					<span className="text-xs text-[#9ca1ab]">
						Shared with weekly plan refresh.
					</span>
				</label>
			</div>

			<div className="rounded-xl border border-[rgba(255,255,255,0.09)] bg-[#101114]/70 px-4 py-3 text-xs text-[#9ca1ab] flex flex-col gap-1">
				<p>
					{settings.accumulatedKm.toFixed(1)} km tracked toward the next
					reminder. {settings.remainingKm.toFixed(1)} km remaining.
				</p>
				<p>{formatLastNotifiedAt(settings.lastNotifiedAt)}</p>
			</div>

			<div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-1 border-t border-[rgba(255,255,255,0.08)]">
				<p className="text-xs text-[#9ca1ab]">
					The `ntfy` host and token are read from the server environment.
				</p>
				<div className="flex flex-wrap items-center gap-2">
					<AnimatedButton
						onClick={handleSendTest}
						disabled={busy || !ntfyTopic.value.trim()}
						className="flex-1 sm:flex-none flex items-center justify-center gap-2 px-4 py-2 text-sm font-medium text-amber-200 bg-amber-500/10 hover:bg-amber-500/20 border border-amber-500/20 hover:border-amber-500/40 rounded-xl transition-[color,background-color,border-color] duration-200 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
					>
						{isRunning("test") ? (
							<>
								<Loader2 className="w-4 h-4 animate-spin" />
								Sending…
							</>
						) : (
							"Send test"
						)}
					</AnimatedButton>
					<AnimatedButton
						onClick={handleReset}
						disabled={busy || settings.accumulatedKm <= 0}
						className="flex-1 sm:flex-none flex items-center justify-center gap-2 px-4 py-2 text-sm font-medium text-[#9ca1ab] bg-transparent hover:bg-red-500/10 border border-[rgba(255,255,255,0.10)] hover:border-red-500/30 rounded-xl transition-[color,background-color,border-color] duration-200 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
					>
						{isRunning("reset") ? (
							<>
								<Loader2 className="w-4 h-4 animate-spin" />
								Resetting…
							</>
						) : (
							"Reset counter"
						)}
					</AnimatedButton>
					<SaveButton
						onClick={handleSave}
						saving={isRunning("save")}
						disabled={
							busy ||
							!isThresholdValid ||
							(enabled.value && ntfyTopic.value.trim() === "")
						}
						className="flex-1 sm:flex-none"
					/>
				</div>
			</div>
		</SettingsSection>
	);
}
