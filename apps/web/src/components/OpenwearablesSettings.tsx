import type { OpenwearablesSettings as OpenwearablesSettingsData } from "@fit-analyzer/shared";
import { AlertCircle, CheckCircle2, Heart, Loader2 } from "lucide-react";
import { useEffect, useState } from "react";
import { updateOpenwearablesSettings } from "../lib/api";
import { useSettings } from "../lib/settingsContext";
import { AnimatedButton } from "./AnimatedButton";
import { SettingsCard } from "./SettingsCard";

export function OpenwearablesSettings() {
	const { data, loading, error } = useSettings();
	const [settings, setSettings] = useState<OpenwearablesSettingsData | null>(
		null,
	);
	const [owUserId, setOwUserId] = useState("");
	const [initialOwUserId, setInitialOwUserId] = useState<string | null>(null);
	const [saving, setSaving] = useState(false);
	const [notification, setNotification] = useState<{
		type: "success" | "error";
		message: string;
	} | null>(null);

	useEffect(() => {
		if (!data) return;
		const id = data.openwearables.owUserId ?? "";
		setSettings(data.openwearables);
		setOwUserId(id);
		setInitialOwUserId(id);
	}, [data]);

	useEffect(() => {
		if (!notification) return;
		const timeoutId = window.setTimeout(() => setNotification(null), 5000);
		return () => window.clearTimeout(timeoutId);
	}, [notification]);

	const isDirty = initialOwUserId !== null && owUserId !== initialOwUserId;

	const handleSave = async () => {
		setSaving(true);
		setNotification(null);
		try {
			const next = await updateOpenwearablesSettings({
				owUserId,
			});
			setSettings(next);
			setOwUserId(next.owUserId ?? "");
			setInitialOwUserId(next.owUserId ?? "");
			setNotification({
				type: "success",
				message: next.owUserId
					? "OpenWearables user ID saved."
					: "OpenWearables integration disabled.",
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
				icon={<Heart className="w-5 h-5 text-rose-300" />}
				title="OpenWearables"
				subtitle="Provide your OpenWearables user ID so the AI coach can access your RHR, sleep, and HRV data for smarter training advice."
				loading={loading}
			>
				{!loading && (
					<>
						<label className="flex flex-col gap-1.5">
							<span className="text-xs font-medium text-[#d5d8de]">
								User ID
							</span>
							<input
								type="text"
								value={owUserId}
								onChange={(event) => setOwUserId(event.target.value)}
								placeholder="Your OpenWearables user ID"
								className="px-3 py-2 text-sm bg-[#101114] border border-[rgba(255,255,255,0.12)] text-[#f3f4f6] rounded-xl focus:outline-none focus:border-[rgba(255,255,255,0.25)]"
							/>
						</label>

						<div className="flex items-center justify-between gap-3 pt-1 border-t border-[rgba(255,255,255,0.08)]">
							<p className="text-xs text-[#9ca1ab]">
								The API key and URL are configured on the server.
							</p>
							<AnimatedButton
								onClick={handleSave}
								disabled={!isDirty || saving}
								className="flex items-center justify-center gap-2 px-4 py-2 text-sm font-medium text-[#b6d2ff] bg-[#6aa6ff]/10 hover:bg-[#6aa6ff]/20 border border-[#6aa6ff]/20 hover:border-[#6aa6ff]/40 rounded-xl transition-[color,background-color,border-color] duration-200 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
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
					</>
				)}
			</SettingsCard>
		</div>
	);
}
