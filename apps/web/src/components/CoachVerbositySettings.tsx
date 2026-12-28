import {
	COACH_VERBOSITIES,
	COACH_VERBOSITY_BLURBS,
	COACH_VERBOSITY_LABELS,
	DEFAULT_COACH_VERBOSITY,
} from "@fit-analyzer/shared";
import { useSettings } from "../lib/settingsContext";
import { useDraft } from "../lib/useDraft";
import {
	SaveButton,
	SettingsSection,
	useSettingsAction,
} from "../pages/settings/settingsShared";

/** The athlete's Verbosity mode — how much detail every coach reply carries. */
export function CoachVerbositySettings() {
	const { data, loading, error, save } = useSettings();
	const saved = data?.coachVerbosity ?? DEFAULT_COACH_VERBOSITY;
	const verbosityDraft = useDraft(saved);
	const { notification, run, isRunning } = useSettingsAction();

	const handleSave = () =>
		run("save", async () => {
			await save({ coachVerbosity: verbosityDraft.value });
			verbosityDraft.settle(verbosityDraft.value);
			return "Coach verbosity updated.";
		});

	return (
		<SettingsSection
			loading={loading}
			error={error?.message}
			notification={notification}
		>
			<div className="flex flex-col gap-2">
				{COACH_VERBOSITIES.map((verbosity) => {
					const active = verbosity === verbosityDraft.value;
					return (
						<button
							key={verbosity}
							type="button"
							aria-pressed={active}
							onClick={() => verbosityDraft.set(verbosity)}
							className={`text-left px-3 py-2.5 rounded-xl border transition-[color,background-color,border-color] duration-200 cursor-pointer ${
								active
									? "bg-[#6aa6ff]/10 border-[#6aa6ff]/40"
									: "border-[rgba(255,255,255,0.10)] hover:border-[#6aa6ff]/25 hover:bg-[#6aa6ff]/5"
							}`}
						>
							<span
								className={`block text-sm font-medium ${
									active ? "text-[#b6d2ff]" : "text-[#d5d8de]"
								}`}
							>
								{COACH_VERBOSITY_LABELS[verbosity]}
							</span>
							<span className="block text-xs text-[#6f747e] mt-0.5">
								{COACH_VERBOSITY_BLURBS[verbosity]}
							</span>
						</button>
					);
				})}
			</div>

			<div className="flex items-center justify-end gap-2 pt-1 border-t border-[rgba(255,255,255,0.08)]">
				<SaveButton
					onClick={handleSave}
					saving={isRunning("save")}
					disabled={verbosityDraft.value === saved}
				/>
			</div>
		</SettingsSection>
	);
}
