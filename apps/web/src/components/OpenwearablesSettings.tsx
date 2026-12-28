import { useSettings } from "../lib/settingsContext";
import { useDraft } from "../lib/useDraft";
import {
	SaveButton,
	SettingsSection,
	useSettingsAction,
} from "../pages/settings/settingsShared";

export function OpenwearablesSettings() {
	const { data, loading, error, save } = useSettings();
	const saved = data?.openwearables.owUserId ?? "";
	const userId = useDraft(saved);
	const { notification, run, isRunning } = useSettingsAction();

	const handleSave = () =>
		run("save", async () => {
			const { openwearables } = await save({ owUserId: userId.value });
			userId.settle(userId.value);
			return openwearables.owUserId
				? "OpenWearables user ID saved."
				: "OpenWearables integration disabled.";
		});

	return (
		<SettingsSection
			loading={loading}
			error={error?.message}
			notification={notification}
		>
			<label className="flex flex-col gap-1.5">
				<span className="text-xs font-medium text-[#d5d8de]">User ID</span>
				<input
					type="text"
					value={userId.value}
					onChange={(event) => userId.set(event.target.value)}
					placeholder="Your OpenWearables user ID"
					className="px-3 py-2 text-sm bg-[#101114] border border-[rgba(255,255,255,0.12)] text-[#f3f4f6] rounded-xl focus:outline-none focus:border-[rgba(255,255,255,0.25)]"
				/>
			</label>

			<div className="flex items-center justify-between gap-3 pt-1 border-t border-[rgba(255,255,255,0.08)]">
				<p className="text-xs text-[#9ca1ab]">
					The API key and URL are configured on the server.
				</p>
				<SaveButton
					onClick={handleSave}
					saving={isRunning("save")}
					disabled={userId.value === saved}
				/>
			</div>
		</SettingsSection>
	);
}
