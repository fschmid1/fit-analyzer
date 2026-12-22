import { useEffect, useState } from "react";
import { BellRing, HeartPulse, Loader2, Mail, Send } from "lucide-react";
import type {
	ProactiveKinds,
	ProactiveSettings,
	UpdateProactiveSettingsBody,
} from "@fit-analyzer/shared";
import { PROACTIVE_KIND_BLURBS } from "@fit-analyzer/shared";
import {
	sendProactiveTestNotification,
	updateNtfyTopic,
	updateProactiveSettings,
} from "../lib/api";
import { useSettings } from "../lib/settingsContext";
import { AnimatedButton } from "./AnimatedButton";
import { SettingsCard } from "./SettingsCard";
import {
	SettingsBanner,
	useAutoNotification,
} from "../pages/settings/settingsShared";

const PUSH_CAP_OPTIONS = [0, 1, 2, 3, 4, 5] as const;

const inputClass =
	"px-3 py-2 text-sm bg-[#101114] border border-[rgba(255,255,255,0.12)] rounded-xl text-[#f3f4f6] outline-none focus:border-[#6aa6ff]/40";

function Toggle({
	label,
	description,
	checked,
	onChange,
	disabled,
}: {
	label: string;
	description?: string;
	checked: boolean;
	onChange: (next: boolean) => void;
	disabled?: boolean;
}) {
	const id = `proactive-${label.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`;
	return (
		<div className="flex items-center justify-between gap-4 rounded-xl border border-[rgba(255,255,255,0.09)] bg-[#101114]/70 px-4 py-3">
			<div id={`${id}-label`}>
				<p className="text-sm font-medium text-[#f3f4f6]">{label}</p>
				{description && (
					<p className="mt-0.5 text-xs text-[#9ca1ab]">{description}</p>
				)}
			</div>
			<button
				type="button"
				role="switch"
				aria-checked={checked}
				aria-labelledby={`${id}-label`}
				disabled={disabled}
				onClick={() => onChange(!checked)}
				className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors duration-200 ${
					disabled ? "cursor-not-allowed opacity-50" : "cursor-pointer"
				} ${checked ? "bg-emerald-500/70" : "bg-[#272a31]"}`}
			>
				<span
					className={`inline-block h-4 w-4 rounded-full bg-white transition-transform duration-200 ${
						checked ? "translate-x-6" : "translate-x-1"
					}`}
				/>
			</button>
		</div>
	);
}

export function ProactiveCoachSettings() {
	const { data, loading, error, refresh } = useSettings();
	const [settings, setSettings] = useState<ProactiveSettings | null>(null);
	const [ntfyTopic, setNtfyTopic] = useState("");
	const [topicSaving, setTopicSaving] = useState(false);
	const [saving, setSaving] = useState(false);
	const [sendingTest, setSendingTest] = useState(false);
	const [notification, showNotification] = useAutoNotification();

	useEffect(() => {
		if (!data) return;
		setSettings(data.proactive);
		setNtfyTopic(data.waxedChainReminder.ntfyTopic);
	}, [data]);

	const savePatch = async (patch: UpdateProactiveSettingsBody) => {
		if (!settings) return;
		const previous = settings;
		setSaving(true);
		showNotification(null);
		try {
			const updated = await updateProactiveSettings(patch);
			setSettings(updated);
			refresh();
		} catch (err) {
			setSettings(data?.proactive ?? previous);
			refresh();
			showNotification({
				type: "error",
				message: err instanceof Error ? err.message : "Failed to save setting",
			});
		} finally {
			setSaving(false);
		}
	};

	const updateKind = (key: keyof ProactiveKinds, value: boolean) => {
		if (!settings) return;
		const kinds = { ...settings.kinds, [key]: value };
		setSettings({ ...settings, kinds });
		void savePatch({ kinds });
	};

	const handleTopicSave = async () => {
		setTopicSaving(true);
		showNotification(null);
		try {
			const topic = await updateNtfyTopic(ntfyTopic);
			setNtfyTopic(topic);
			refresh();
			showNotification({
				type: "success",
				message: "Notification topic updated.",
			});
		} catch (err) {
			showNotification({
				type: "error",
				message: err instanceof Error ? err.message : "Failed to update topic",
			});
		} finally {
			setTopicSaving(false);
		}
	};

	const handleTest = async () => {
		setSendingTest(true);
		showNotification(null);
		try {
			await sendProactiveTestNotification();
			showNotification({
				type: "success",
				message: "Test notification sent.",
			});
		} catch (err) {
			showNotification({
				type: "error",
				message:
					err instanceof Error
						? err.message
						: "Failed to send test notification",
			});
		} finally {
			setSendingTest(false);
		}
	};

	const disabled = loading || !settings || saving;

	return (
		<div className="flex flex-col gap-4">
			{error && (
				<SettingsBanner
					notification={{ type: "error", message: error.message }}
				/>
			)}
			{notification && <SettingsBanner notification={notification} />}

			<SettingsCard
				icon={<BellRing className="w-5 h-5 text-[#6aa6ff]" />}
				title="Proactive coach"
				subtitle="Short coach check-ins after planned rides, on readiness mornings and after missed sessions."
				loading={loading}
			>
				{settings && (
					<>
						<Toggle
							label="Enable proactive coach"
							description="Opt-in — each enabled trigger can cost a model call."
							checked={settings.enabled}
							disabled={disabled}
							onChange={(enabled) => {
								setSettings({ ...settings, enabled });
								void savePatch({ enabled });
							}}
						/>

						<div className="flex flex-col gap-2">
							<p className="text-xs font-semibold uppercase tracking-wider text-[#8a8f99]">
								Check-in kinds
							</p>
							<Toggle
								label="Ride debriefs"
								description={PROACTIVE_KIND_BLURBS.ride_debrief}
								checked={settings.kinds.rideDebrief}
								disabled={disabled || !settings.enabled}
								onChange={(value) => updateKind("rideDebrief", value)}
							/>
							<Toggle
								label="Readiness"
								description={PROACTIVE_KIND_BLURBS.readiness}
								checked={settings.kinds.readiness}
								disabled={disabled || !settings.enabled}
								onChange={(value) => updateKind("readiness", value)}
							/>
							<Toggle
								label="Missed workouts"
								description={PROACTIVE_KIND_BLURBS.missed_workout}
								checked={settings.kinds.missedWorkout}
								disabled={disabled || !settings.enabled}
								onChange={(value) => updateKind("missedWorkout", value)}
							/>
						</div>

						<Toggle
							label="Push via ntfy"
							description="Uses the shared topic below; with no topic, check-ins stay in-app."
							checked={settings.push}
							disabled={disabled || !settings.enabled}
							onChange={(push) => {
								setSettings({ ...settings, push });
								void savePatch({ push });
							}}
						/>

						<div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
							<label className="flex flex-col gap-1.5">
								<span className="text-xs font-medium text-[#d5d8de]">
									Quiet start
								</span>
								<input
									type="time"
									value={settings.quietStart}
									disabled={disabled}
									onChange={(e) =>
										setSettings({ ...settings, quietStart: e.target.value })
									}
									onBlur={() => {
										if (
											data &&
											settings.quietStart !== data.proactive.quietStart
										) {
											void savePatch({ quietStart: settings.quietStart });
										}
									}}
									className={inputClass}
								/>
							</label>
							<label className="flex flex-col gap-1.5">
								<span className="text-xs font-medium text-[#d5d8de]">
									Quiet end
								</span>
								<input
									type="time"
									value={settings.quietEnd}
									disabled={disabled}
									onChange={(e) =>
										setSettings({ ...settings, quietEnd: e.target.value })
									}
									onBlur={() => {
										if (data && settings.quietEnd !== data.proactive.quietEnd) {
											void savePatch({ quietEnd: settings.quietEnd });
										}
									}}
									className={inputClass}
								/>
							</label>
							<label className="flex flex-col gap-1.5">
								<span className="text-xs font-medium text-[#d5d8de]">
									Max pushes per day
								</span>
								<select
									value={settings.maxPushesPerDay}
									disabled={disabled}
									onChange={(e) => {
										const maxPushesPerDay = Number(e.target.value);
										setSettings({ ...settings, maxPushesPerDay });
										void savePatch({ maxPushesPerDay });
									}}
									className={inputClass}
								>
									{PUSH_CAP_OPTIONS.map((n) => (
										<option key={n} value={n}>
											{n}
										</option>
									))}
								</select>
							</label>
						</div>
						<p className="text-xs text-[#9ca1ab]">
							Quiet hours are in your training timezone. Setting the same start
							and end time disables quiet hours.
						</p>

						<label className="flex flex-col gap-1.5">
							<span className="flex items-center gap-1.5 text-xs font-medium text-[#d5d8de]">
								<Mail className="h-3.5 w-3.5 text-amber-300" />
								ntfy topic
							</span>
							<div className="flex items-center gap-2">
								<input
									type="text"
									value={ntfyTopic}
									onChange={(event) => setNtfyTopic(event.target.value)}
									placeholder="training-plan"
									className={`flex-1 ${inputClass}`}
								/>
								<AnimatedButton
									onClick={handleTopicSave}
									disabled={topicSaving}
									className="flex items-center gap-2 rounded-xl border border-[#6aa6ff]/20 bg-[#6aa6ff]/10 px-4 py-2 text-sm font-medium text-[#b6d2ff] transition-colors duration-200 hover:border-[#6aa6ff]/40 hover:bg-[#6aa6ff]/20 cursor-pointer disabled:cursor-not-allowed disabled:opacity-50"
								>
									{topicSaving ? (
										<Loader2 className="h-4 w-4 animate-spin" />
									) : (
										"Save"
									)}
								</AnimatedButton>
							</div>
							<span className="text-xs text-[#9ca1ab]">
								Shared with waxed-chain reminders and the weekly plan refresh.
							</span>
						</label>

						<div className="flex flex-wrap items-center gap-3">
							<AnimatedButton
								onClick={handleTest}
								disabled={sendingTest}
								className="flex items-center gap-2 rounded-xl border border-[rgba(255,255,255,0.12)] px-4 py-2 text-sm font-medium text-[#d5d8de] transition-colors hover:border-[rgba(255,255,255,0.20)] hover:text-[#f3f4f6] cursor-pointer disabled:cursor-not-allowed disabled:opacity-50"
							>
								{sendingTest ? (
									<Loader2 className="h-4 w-4 animate-spin" />
								) : (
									<Send className="h-4 w-4" />
								)}
								Send test notification
							</AnimatedButton>
							<span className="flex items-center gap-1.5 text-xs text-[#6f747e]">
								<HeartPulse className="h-3.5 w-3.5" />
								Bypasses quiet hours and the daily cap; creates no check-in.
							</span>
						</div>

						<div className="rounded-xl border border-[rgba(255,255,255,0.09)] bg-[#101114]/70 px-4 py-3 text-xs leading-relaxed text-[#9ca1ab]">
							<p>
								Check-ins use your global coach model. Proactive runs are
								read-only and never edit the plan or profile.
							</p>
							<p className="mt-1">
								Pushes go to your ntfy topic. Readiness pushes are intentionally
								generic (no health numbers) for privacy. Non-ride missed-session
								checks require intervals.icu connected.
							</p>
						</div>
					</>
				)}
			</SettingsCard>
		</div>
	);
}
