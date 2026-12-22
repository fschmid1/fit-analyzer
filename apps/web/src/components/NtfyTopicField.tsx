import { useEffect, useState } from "react";
import { BellRing, Loader2 } from "lucide-react";
import { updateNtfyTopic } from "../lib/api";
import { AnimatedButton } from "./AnimatedButton";

interface NtfyTopicFieldProps {
	topic: string;
	helperText?: string;
	onNotify: (
		notification: { type: "success" | "error"; message: string } | null,
	) => void;
	onSaved?: () => void;
}

/** Shared ntfy topic field + save flow used by notification-enabled settings cards. */
export function NtfyTopicField({
	topic,
	helperText,
	onNotify,
	onSaved,
}: NtfyTopicFieldProps) {
	const [value, setValue] = useState(topic);
	const [saving, setSaving] = useState(false);

	useEffect(() => {
		setValue(topic);
	}, [topic]);

	const handleSave = async () => {
		setSaving(true);
		onNotify(null);
		try {
			const saved = await updateNtfyTopic(value);
			setValue(saved);
			onSaved?.();
			onNotify({
				type: "success",
				message: "Notification topic updated.",
			});
		} catch (err) {
			onNotify({
				type: "error",
				message: err instanceof Error ? err.message : "Failed to update topic",
			});
		} finally {
			setSaving(false);
		}
	};

	return (
		<label className="flex flex-col gap-1.5">
			<span className="flex items-center gap-1.5 text-xs font-medium text-[#d5d8de]">
				<BellRing className="h-3.5 w-3.5 text-amber-300" />
				ntfy topic
			</span>
			<div className="flex items-center gap-2">
				<input
					type="text"
					value={value}
					onChange={(event) => setValue(event.target.value)}
					placeholder="training-plan"
					className="flex-1 px-3 py-2 text-sm bg-[#101114] border border-[rgba(255,255,255,0.12)] text-[#f3f4f6] rounded-xl focus:outline-none focus:border-[rgba(255,255,255,0.25)]"
				/>
				<AnimatedButton
					onClick={handleSave}
					disabled={saving}
					className="flex items-center gap-2 px-4 py-2 text-sm font-medium text-[#b6d2ff] bg-[#6aa6ff]/10 hover:bg-[#6aa6ff]/20 border border-[#6aa6ff]/20 hover:border-[#6aa6ff]/40 rounded-xl transition-colors duration-200 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
				>
					{saving ? <Loader2 className="w-4 h-4 animate-spin" /> : "Save"}
				</AnimatedButton>
			</div>
			{helperText && (
				<span className="text-xs text-[#9ca1ab]">{helperText}</span>
			)}
		</label>
	);
}
