import {
	DEFAULT_COACH_INSTRUCTIONS,
	MAX_COACH_INSTRUCTIONS_LENGTH,
} from "@fit-analyzer/shared";
import { useSettings } from "../lib/settingsContext";
import { useDraft } from "../lib/useDraft";
import {
	SaveButton,
	SettingsSection,
	useSettingsAction,
} from "../pages/settings/settingsShared";

const fieldClass =
	"w-full px-3 py-2 text-sm bg-[#101114] border border-[rgba(255,255,255,0.12)] rounded-lg text-[#f3f4f6] placeholder-[#484c55] outline-none focus:border-[#6aa6ff]/40 transition-colors resize-y";

/** The athlete's own standing instructions, appended to every coach prompt. */
export function CoachInstructionsSettings() {
	const { data, loading, error, save } = useSettings();
	const saved = data?.coachInstructions ?? DEFAULT_COACH_INSTRUCTIONS;
	const instructions = useDraft(saved);
	const { notification, run, isRunning } = useSettingsAction();

	const handleSave = () =>
		run("save", async () => {
			await save({ coachInstructions: instructions.value });
			instructions.settle(instructions.value);
			return "Coach instructions updated.";
		});

	return (
		<SettingsSection
			loading={loading}
			error={error?.message}
			notification={notification}
		>
			<div className="flex flex-col gap-1.5">
				<label
					htmlFor="coach-instructions"
					className="text-xs font-medium text-[#d5d8de]"
				>
					How should the coach fine-tune its answers?
				</label>
				<textarea
					id="coach-instructions"
					rows={5}
					value={instructions.value}
					maxLength={MAX_COACH_INSTRUCTIONS_LENGTH}
					onChange={(event) => instructions.set(event.target.value)}
					placeholder="e.g. Always mention how a session affects my goal event. Assume I train indoors on weekdays. Explain any acronym the first time you use it."
					className={fieldClass}
				/>
				<div className="flex items-start justify-between gap-3">
					<p className="text-[11px] text-[#6f747e]">
						Applies to trainer chat, ride analysis and the weekly plan refresh.
						Verbosity still sets how long replies are.
					</p>
					<span className="shrink-0 text-[11px] font-mono text-[#484c55]">
						{instructions.value.length}/{MAX_COACH_INSTRUCTIONS_LENGTH}
					</span>
				</div>
			</div>

			<div className="flex items-center justify-end gap-2 pt-1 border-t border-[rgba(255,255,255,0.08)]">
				<SaveButton
					onClick={handleSave}
					saving={isRunning("save")}
					disabled={instructions.value.trim() === saved}
				/>
			</div>
		</SettingsSection>
	);
}
