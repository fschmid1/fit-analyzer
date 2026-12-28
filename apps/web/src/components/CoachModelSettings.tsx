import { AVAILABLE_MODELS, type ModelEntry } from "@fit-analyzer/shared";
import { useEffect, useState } from "react";
import { fetchAvailableModels } from "../lib/api";
import { useSettings } from "../lib/settingsContext";
import { useDraft } from "../lib/useDraft";
import {
	SaveButton,
	SettingsSection,
	useSettingsAction,
} from "../pages/settings/settingsShared";
import { ModelPicker } from "./trainer/ModelPicker";

export function CoachModelSettings() {
	const { data, loading, error, save } = useSettings();
	const [models, setModels] = useState<ModelEntry[] | null>(null);
	const { notification, run, isRunning } = useSettingsAction();

	const saved = data?.coachModel.coachModel;
	const available = models ?? AVAILABLE_MODELS;
	// A stored model that is no longer offered falls back to the first one.
	const model = useDraft(
		available.find((m) => m.id === saved)?.id ??
			available[0]?.id ??
			AVAILABLE_MODELS[0].id,
	);
	const favorites = useDraft(data?.favoriteModels ?? []);

	useEffect(() => {
		fetchAvailableModels()
			.then(setModels)
			.catch((err) => {
				console.error("Failed to load models:", err);
				setModels([...AVAILABLE_MODELS]);
			});
	}, []);

	const handleSave = () =>
		run("save", async () => {
			await save({ coachModel: model.value });
			model.settle(model.value);
			return "Coach model updated.";
		});

	const handleToggleFavorite = (modelId: string) => {
		const next = favorites.value.includes(modelId)
			? favorites.value.filter((id) => id !== modelId)
			: [...favorites.value, modelId];
		favorites.set(next);
		void run("favorites", async () => {
			try {
				await save({ favoriteModels: next });
			} finally {
				// Stored, or rejected: either way the saved list is right again.
				favorites.settle(next);
			}
			return undefined;
		});
	};

	return (
		<SettingsSection
			loading={loading || models === null}
			error={error?.message}
			notification={notification}
		>
			<div className="flex flex-col gap-1.5">
				<span className="text-xs font-medium text-[#d5d8de]">Model</span>
				<ModelPicker
					currentModel={model.value}
					defaultModel={null}
					availableModels={[...available]}
					onChange={model.set}
					favorites={favorites.value}
					onToggleFavorite={handleToggleFavorite}
				/>
			</div>

			<div className="flex items-center justify-end gap-2 pt-1 border-t border-[rgba(255,255,255,0.08)]">
				<SaveButton
					onClick={handleSave}
					saving={isRunning("save")}
					disabled={model.value === saved}
				/>
			</div>
		</SettingsSection>
	);
}
