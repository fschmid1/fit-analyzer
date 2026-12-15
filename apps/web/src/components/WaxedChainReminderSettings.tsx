import { useEffect, useState } from "react";
import { AlertCircle, BellRing, CheckCircle2, Loader2 } from "lucide-react";
import type { WaxedChainReminderSettings as WaxedChainReminderSettingsData } from "@fit-analyzer/shared";
import {
	resetWaxedChainReminderProgress,
	sendWaxedChainReminderTest,
	updateWaxedChainReminderSettings,
} from "../lib/api";
import { useSettings } from "../lib/settingsContext";
import { AnimatedButton } from "./AnimatedButton";
import { SettingsCard } from "./SettingsCard";

function formatLastNotifiedAt(value: string | null): string {
	if (!value) return "No reminder sent yet";
	const date = new Date(value);
	if (Number.isNaN(date.getTime())) return "No reminder sent yet";
	return `Last reminder sent ${date.toLocaleString()}`;
}

export function WaxedChainReminderSettings() {
	const { data, loading, error } = useSettings();
	const [settings, setSettings] =
		useState<WaxedChainReminderSettingsData | null>(null);
	const [enabled, setEnabled] = useState(false);
	const [thresholdKm, setThresholdKm] = useState("300");
	const [ntfyTopic, setNtfyTopic] = useState("");
	const [saving, setSaving] = useState(false);
	const [resetting, setResetting] = useState(false);
	const [sendingTest, setSendingTest] = useState(false);
	const [notification, setNotification] = useState<{
		type: "success" | "error";
		message: string;
	} | null>(null);

	useEffect(() => {
		if (!data) return;
		setSettings(data.waxedChainReminder);
		setEnabled(data.waxedChainReminder.enabled);
		setThresholdKm(String(data.waxedChainReminder.thresholdKm));
		setNtfyTopic(data.waxedChainReminder.ntfyTopic);
	}, [data]);

	useEffect(() => {
		if (!notification) return;
		const timeoutId = window.setTimeout(() => setNotification(null), 5000);
		return () => window.clearTimeout(timeoutId);
	}, [notification]);

	const handleSave = async () => {
		const parsedThresholdKm = Number(thresholdKm);
		setSaving(true);
		setNotification(null);
		try {
			const nextSettings = await updateWaxedChainReminderSettings({
				enabled,
				thresholdKm: parsedThresholdKm,
				ntfyTopic,
			});
			setSettings(nextSettings);
			setEnabled(nextSettings.enabled);
			setThresholdKm(String(nextSettings.thresholdKm));
			setNtfyTopic(nextSettings.ntfyTopic);
			setNotification({
				type: "success",
				message: "Waxed chain reminders updated.",
			});
		} catch (error) {
			setNotification({
				type: "error",
				message:
					error instanceof Error ? error.message : "Failed to save settings",
			});
		} finally {
			setSaving(false);
		}
	};

	const handleReset = async () => {
		setResetting(true);
		setNotification(null);
		try {
			const nextSettings = await resetWaxedChainReminderProgress();
			setSettings(nextSettings);
			setNotification({
				type: "success",
				message: "Waxed chain reminder progress reset.",
			});
		} catch (error) {
			setNotification({
				type: "error",
				message:
					error instanceof Error
						? error.message
						: "Failed to reset reminder progress",
			});
		} finally {
			setResetting(false);
		}
	};

	const handleSendTest = async () => {
		setSendingTest(true);
		setNotification(null);
		try {
			await sendWaxedChainReminderTest();
			setNotification({
				type: "success",
				message: "Test notification sent.",
			});
		} catch (error) {
			setNotification({
				type: "error",
				message:
					error instanceof Error
						? error.message
						: "Failed to send test notification",
			});
		} finally {
			setSendingTest(false);
		}
	};

	const thresholdValue = Number(thresholdKm);
	const isThresholdValid =
		Number.isFinite(thresholdValue) && thresholdValue > 0;
	const isSaveDisabled =
		saving ||
		resetting ||
		sendingTest ||
		!isThresholdValid ||
		(enabled && ntfyTopic.trim().length === 0);
	const isResetDisabled =
		resetting ||
		saving ||
		sendingTest ||
		!settings ||
		settings.accumulatedKm <= 0;
	const isSendTestDisabled =
		sendingTest || saving || resetting || !ntfyTopic.trim();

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
				icon={<BellRing className="w-5 h-5 text-amber-300" />}
				title="Waxed chain reminders"
				subtitle="Send an `ntfy` notification when newly added rides cross your maintenance threshold."
				loading={loading}
			>
				{!loading && (
					<>
						<div className="flex items-center justify-between gap-4 rounded-xl border border-[rgba(255,255,255,0.09)] bg-[#121311]/70 px-4 py-3">
							<div id="waxed-chain-reminders-label">
								<p className="text-sm font-medium text-[#f1f0ea]">
									Enable reminders
								</p>
								<p className="text-xs text-[#a5a499] mt-0.5">
									Track distance from newly imported or uploaded activities.
								</p>
							</div>
							<button
								type="button"
								role="switch"
								aria-checked={enabled}
								aria-labelledby="waxed-chain-reminders-label"
								onClick={() => setEnabled((value) => !value)}
								className={`relative inline-flex h-6 w-11 items-center rounded-full transition-colors duration-200 cursor-pointer shrink-0 ${
									enabled ? "bg-emerald-500/70" : "bg-[#272823]"
								}`}
							>
								<span
									className={`inline-block h-4 w-4 rounded-full bg-white transition-transform duration-200 ${
										enabled ? "translate-x-6" : "translate-x-1"
									}`}
								/>
							</button>
						</div>

						<div className="grid gap-3 sm:grid-cols-2">
							<label className="flex flex-col gap-1.5">
								<span className="text-xs font-medium text-[#d4d3c8]">
									Reminder after km
								</span>
								<input
									type="number"
									min="1"
									step="1"
									value={thresholdKm}
									onChange={(event) => setThresholdKm(event.target.value)}
									className="px-3 py-2 text-sm bg-[#121311] border border-[rgba(255,255,255,0.12)] text-[#f1f0ea] rounded-xl focus:outline-none focus:border-[rgba(255,255,255,0.25)]"
								/>
							</label>

							<label className="flex flex-col gap-1.5">
								<span className="text-xs font-medium text-[#d4d3c8]">
									`ntfy` topic
								</span>
								<input
									type="text"
									value={ntfyTopic}
									onChange={(event) => setNtfyTopic(event.target.value)}
									placeholder="bike-maintenance"
									className="px-3 py-2 text-sm bg-[#121311] border border-[rgba(255,255,255,0.12)] text-[#f1f0ea] rounded-xl focus:outline-none focus:border-[rgba(255,255,255,0.25)]"
								/>
								<span className="text-xs text-[#a5a499]">
									Shared with weekly plan refresh.
								</span>
							</label>
						</div>

						{settings && (
							<div className="rounded-xl border border-[rgba(255,255,255,0.09)] bg-[#121311]/70 px-4 py-3 text-xs text-[#a5a499] flex flex-col gap-1">
								<p>
									{settings.accumulatedKm.toFixed(1)} km tracked toward the next
									reminder. {settings.remainingKm.toFixed(1)} km remaining.
								</p>
								<p>{formatLastNotifiedAt(settings.lastNotifiedAt)}</p>
							</div>
						)}

						<div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-1 border-t border-[rgba(255,255,255,0.08)]">
							<p className="text-xs text-[#a5a499]">
								The `ntfy` host and token are read from the server environment.
							</p>
							<div className="flex flex-wrap items-center gap-2">
								<AnimatedButton
									onClick={handleSendTest}
									disabled={isSendTestDisabled}
									className="flex-1 sm:flex-none flex items-center justify-center gap-2 px-4 py-2 text-sm font-medium text-amber-200 bg-amber-500/10 hover:bg-amber-500/20 border border-amber-500/20 hover:border-amber-500/40 rounded-xl transition-[color,background-color,border-color] duration-200 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
								>
									{sendingTest ? (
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
									disabled={isResetDisabled}
									className="flex-1 sm:flex-none flex items-center justify-center gap-2 px-4 py-2 text-sm font-medium text-[#a5a499] bg-transparent hover:bg-red-500/10 border border-[rgba(255,255,255,0.10)] hover:border-red-500/30 rounded-xl transition-[color,background-color,border-color] duration-200 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
								>
									{resetting ? (
										<>
											<Loader2 className="w-4 h-4 animate-spin" />
											Resetting…
										</>
									) : (
										"Reset counter"
									)}
								</AnimatedButton>
								<AnimatedButton
									onClick={handleSave}
									disabled={isSaveDisabled}
									className="flex-1 sm:flex-none flex items-center justify-center gap-2 px-4 py-2 text-sm font-medium text-[#d9f0a3] bg-[#c5e86c]/10 hover:bg-[#c5e86c]/20 border border-[#c5e86c]/20 hover:border-[#c5e86c]/40 rounded-xl transition-[color,background-color,border-color] duration-200 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
								>
									{saving ? (
										<>
											<Loader2 className="w-4 h-4 animate-spin" />
											Saving…
										</>
									) : (
										"Save"
									)}
								</AnimatedButton>
							</div>
						</div>
					</>
				)}
			</SettingsCard>
		</div>
	);
}
