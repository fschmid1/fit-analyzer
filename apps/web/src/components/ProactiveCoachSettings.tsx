import { HeartPulse, Loader2, Send } from "lucide-react";
import type {
	CheckinKind,
	ProactiveKinds,
	ProactiveSettings,
	UpdateProactiveSettingsBody,
} from "@fit-analyzer/shared";
import {
	PROACTIVE_KIND_BLURBS,
	PROACTIVE_KIND_LABELS,
} from "../lib/proactiveCopy";
import { sendProactiveTestNotification } from "../lib/api";
import { useSettings } from "../lib/settingsContext";
import { useDraft } from "../lib/useDraft";
import { AnimatedButton } from "./AnimatedButton";
import { NtfyTopicField } from "./NtfyTopicField";
import { SettingsToggle } from "./SettingsToggle";
import {
	SettingsSection,
	useSettingsAction,
} from "../pages/settings/settingsShared";

const PUSH_CAP_OPTIONS = [0, 1, 2, 3, 4, 5] as const;

const KIND_TOGGLES: Array<{ key: keyof ProactiveKinds; kind: CheckinKind }> = [
	{ key: "rideDebrief", kind: "ride_debrief" },
	{ key: "readiness", kind: "readiness" },
	{ key: "missedWorkout", kind: "missed_workout" },
];

const QUIET_FIELDS = [
	{ key: "quietStart", label: "Quiet start" },
	{ key: "quietEnd", label: "Quiet end" },
] as const;

const inputClass =
	"px-3 py-2 text-sm bg-[#101114] border border-[rgba(255,255,255,0.12)] rounded-xl text-[#f3f4f6] outline-none focus:border-[#6aa6ff]/40";

export function ProactiveCoachSettings() {
	const { data, loading, error } = useSettings();
	return (
		<SettingsSection loading={loading} error={error?.message}>
			{data && <ProactiveCoachForm saved={data.proactive} />}
		</SettingsSection>
	);
}

function ProactiveCoachForm({ saved }: { saved: ProactiveSettings }) {
	const { save } = useSettings();
	const draft = useDraft(saved);
	const settings = draft.value;
	const { notification, run, isRunning } = useSettingsAction();

	const savePatch = (
		patch: UpdateProactiveSettingsBody,
		action: "save" | "quietHours" = "save",
	) => {
		const next: ProactiveSettings = {
			...settings,
			...patch,
			kinds: { ...settings.kinds, ...patch.kinds },
		};
		draft.set(next);
		void run(action, async () => {
			try {
				await save({ proactive: patch });
			} finally {
				// Stored, or rejected: either way the saved value is right again.
				draft.settle(next);
			}
			return undefined;
		});
	};

	const handleTest = () =>
		run("test", async () => {
			await sendProactiveTestNotification();
			return "Test notification sent.";
		});

	// Quiet hours save on blur, often because another control is being clicked.
	// Disabling the controls then would swallow that click; overlapping saves
	// are sent in order anyway.
	const disabled = isRunning("save");

	return (
		<SettingsSection notification={notification}>
			<SettingsToggle
				label="Enable proactive coach"
				description="Opt-in — each enabled trigger can cost a model call."
				checked={settings.enabled}
				disabled={disabled}
				onChange={(enabled) => savePatch({ enabled })}
			/>

			<div className="flex flex-col gap-2">
				<p className="text-xs font-semibold uppercase tracking-wider text-[#8a8f99]">
					Check-in kinds
				</p>
				{KIND_TOGGLES.map(({ key, kind }) => (
					<SettingsToggle
						key={key}
						label={PROACTIVE_KIND_LABELS[kind]}
						description={PROACTIVE_KIND_BLURBS[kind]}
						checked={settings.kinds[key]}
						disabled={disabled || !settings.enabled}
						onChange={(value) =>
							savePatch({ kinds: { ...settings.kinds, [key]: value } })
						}
					/>
				))}
			</div>

			<SettingsToggle
				label="Push via ntfy"
				description="Uses the shared topic below; with no topic, check-ins stay in-app."
				checked={settings.push}
				disabled={disabled || !settings.enabled}
				onChange={(push) => savePatch({ push })}
			/>

			<div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
				{QUIET_FIELDS.map(({ key, label }) => (
					<label key={key} className="flex flex-col gap-1.5">
						<span className="text-xs font-medium text-[#d5d8de]">{label}</span>
						<input
							type="time"
							value={settings[key]}
							disabled={disabled}
							onChange={(e) =>
								draft.set({ ...settings, [key]: e.target.value })
							}
							onBlur={() => {
								if (settings[key] !== saved[key]) {
									savePatch({ [key]: settings[key] }, "quietHours");
								}
							}}
							className={inputClass}
						/>
					</label>
				))}
				<label className="flex flex-col gap-1.5">
					<span className="text-xs font-medium text-[#d5d8de]">
						Max pushes per day
					</span>
					<select
						value={settings.maxPushesPerDay}
						disabled={disabled}
						onChange={(e) => {
							const maxPushesPerDay = Number(e.target.value);
							savePatch({ maxPushesPerDay });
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
				Quiet hours are in your training timezone. Setting the same start and
				end time disables quiet hours.
			</p>

			<NtfyTopicField
				run={run}
				saving={isRunning("topic")}
				helperText="Shared with waxed-chain reminders and the weekly plan refresh."
			/>

			<label className="flex flex-col gap-1.5">
				<span className="text-xs font-medium text-[#d5d8de]">
					Open check-ins from ntfy in
				</span>
				<select
					value={settings.pushOpens}
					disabled={disabled}
					onChange={(e) =>
						savePatch({ pushOpens: e.target.value === "app" ? "app" : "web" })
					}
					className={inputClass}
				>
					<option value="web">Web app</option>
					<option value="app">iOS app</option>
				</select>
				<span className="text-xs text-[#9ca1ab]">
					The iOS app has to be installed on the phone that gets the push. Send
					a test notification and tap it to try.
				</span>
			</label>

			<div className="flex flex-wrap items-center gap-3">
				<AnimatedButton
					onClick={handleTest}
					disabled={isRunning("test")}
					className="flex items-center gap-2 rounded-xl border border-[rgba(255,255,255,0.12)] px-4 py-2 text-sm font-medium text-[#d5d8de] transition-colors hover:border-[rgba(255,255,255,0.20)] hover:text-[#f3f4f6] cursor-pointer disabled:cursor-not-allowed disabled:opacity-50"
				>
					{isRunning("test") ? (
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
					Check-ins use your global coach model. Proactive runs are read-only
					and never edit the plan or profile.
				</p>
				<p className="mt-1">
					Pushes go to your ntfy topic. Readiness pushes are intentionally
					generic (no health numbers) for privacy. Non-ride missed-session
					checks need intervals.icu or workouts from the iOS app.
				</p>
			</div>
		</SettingsSection>
	);
}
