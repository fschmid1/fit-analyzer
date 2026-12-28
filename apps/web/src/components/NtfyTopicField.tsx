import { BellRing } from "lucide-react";
import { useSettings } from "../lib/settingsContext";
import { useDraft } from "../lib/useDraft";
import {
	SaveButton,
	type useSettingsAction,
} from "../pages/settings/settingsShared";

interface NtfyTopicFieldProps {
	/** The card's action runner; the save reports as its "topic" action. */
	run: ReturnType<typeof useSettingsAction>["run"];
	saving: boolean;
	helperText: string;
}

/** The one ntfy topic every notification shares, editable from several cards. */
export function NtfyTopicField({
	run,
	saving,
	helperText,
}: NtfyTopicFieldProps) {
	const { data, save } = useSettings();
	const topic = useDraft(data?.waxedChainReminder.ntfyTopic ?? "");

	const handleSave = () =>
		run("topic", async () => {
			await save({ ntfyTopic: topic.value });
			topic.settle(topic.value);
			return "Notification topic updated.";
		});

	return (
		<label className="flex flex-col gap-1.5">
			<span className="flex items-center gap-1.5 text-xs font-medium text-[#d5d8de]">
				<BellRing className="h-3.5 w-3.5 text-amber-300" />
				ntfy topic
			</span>
			<div className="flex items-center gap-2">
				<input
					type="text"
					value={topic.value}
					onChange={(event) => topic.set(event.target.value)}
					placeholder="training-plan"
					className="flex-1 px-3 py-2 text-sm bg-[#101114] border border-[rgba(255,255,255,0.12)] text-[#f3f4f6] rounded-xl focus:outline-none focus:border-[rgba(255,255,255,0.25)]"
				/>
				<SaveButton onClick={handleSave} saving={saving} />
			</div>
			<span className="text-xs text-[#9ca1ab]">{helperText}</span>
		</label>
	);
}
