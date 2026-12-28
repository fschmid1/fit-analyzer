import type { HealthSource } from "@fit-analyzer/shared";
import {
	CheckCircle2,
	Copy,
	Loader2,
	RefreshCw,
	Shield,
	Smartphone,
	Trash2,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { clearHaeSettings, generateHaeKey } from "../lib/api";
import { copyText } from "../lib/clipboard";
import { utcToLocaleString } from "../lib/formatters";
import { useSettings } from "../lib/settingsContext";
import { useIntegration } from "../pages/settings/integrationsStatus";
import {
	SettingsSection,
	useSettingsAction,
} from "../pages/settings/settingsShared";
import { AnimatedButton } from "./AnimatedButton";
import { ConfirmDialog } from "./ConfirmDialog";

const MASKED_KEY = "••••••••";

export function HealthAutoExportSettings() {
	const { status, setStatus, loading, error } = useIntegration("hae");
	const { save } = useSettings();
	const { notification, run, isRunning, busy } = useSettingsAction();
	/** The full key, known only right after generating it. */
	const [newKey, setNewKey] = useState<string | null>(null);
	const [confirmingClear, setConfirmingClear] = useState(false);
	const [copied, setCopied] = useState(false);
	const copyTimeoutRef = useRef<ReturnType<typeof setTimeout>>();

	useEffect(() => () => clearTimeout(copyTimeoutRef.current), []);

	if (!status) return <SettingsSection loading={loading} error={error} />;

	const healthSource = status.healthSource ?? "openwearables";
	const shownKey = newKey ?? (status.configured ? MASKED_KEY : null);

	const handleGenerateKey = () =>
		run("generate", async () => {
			const { apiKey } = await generateHaeKey();
			setNewKey(apiKey);
			setStatus({ ...status, configured: true });
			return "API key generated. Copy it now — it won’t be shown again.";
		});

	const handleClear = () =>
		run("clear", async () => {
			await clearHaeSettings();
			setNewKey(null);
			setStatus({ ...status, configured: false, lastSyncAt: null });
			return "Health Auto Export cleared.";
		});

	const handleCopyKey = async () => {
		if (!newKey || !(await copyText(newKey))) return;
		setCopied(true);
		clearTimeout(copyTimeoutRef.current);
		copyTimeoutRef.current = setTimeout(() => setCopied(false), 2000);
	};

	const handleSourceChange = (source: HealthSource) =>
		run("source", async () => {
			const { healthAutoExport } = await save({ healthSource: source });
			setStatus({ ...status, healthSource: healthAutoExport.healthSource });
			return undefined;
		});

	return (
		<SettingsSection notification={notification}>
			{confirmingClear && (
				<ConfirmDialog
					message="Clear Health Auto Export data and API key?"
					confirmLabel="Clear"
					onCancel={() => setConfirmingClear(false)}
					onConfirm={() => {
						setConfirmingClear(false);
						void handleClear();
					}}
				/>
			)}
			{/* Health Source Selector */}
			<div className="flex flex-col gap-2">
				<span className="text-xs font-medium text-[#d5d8de]">
					Health Data Source
				</span>
				<div className="flex gap-2">
					{(
						[
							{ value: "openwearables", label: "OpenWearables" },
							{
								value: "health_auto_export",
								label: "Health Auto Export",
							},
							{ value: "auto", label: "Auto" },
						] as const
					).map((option) => (
						<button
							type="button"
							key={option.value}
							onClick={() => handleSourceChange(option.value)}
							className={`px-3 py-1.5 text-xs font-medium rounded-lg transition-colors ${
								healthSource === option.value
									? "bg-[#6aa6ff]/20 text-[#b6d2ff] border border-[#6aa6ff]/30"
									: "bg-[#101114] text-[#9ca1ab] border border-[rgba(255,255,255,0.10)] hover:text-[#d5d8de]"
							}`}
						>
							{option.label}
						</button>
					))}
				</div>
				<p className="text-xs text-[#6f747e]">
					{healthSource === "auto"
						? "Uses whichever source has the most recent data."
						: healthSource === "health_auto_export"
							? "Data will be pulled from Health Auto Export."
							: "Data will be pulled from OpenWearables."}
				</p>
			</div>

			{/* API Key */}
			<div className="flex flex-col gap-2">
				<span className="text-xs font-medium text-[#d5d8de]">API Key</span>
				{shownKey ? (
					<div className="flex items-center gap-2">
						<div className="flex items-center gap-2 flex-1 px-3 py-2 text-sm bg-[#101114] border border-[rgba(255,255,255,0.12)] text-[#f3f4f6] rounded-xl">
							<Shield className="w-4 h-4 text-[#6aa6ff] shrink-0" />
							<span className="font-mono text-xs">{shownKey}</span>
						</div>
						{newKey && (
							<button
								type="button"
								onClick={handleCopyKey}
								className="p-2 rounded-lg bg-[#101114] border border-[rgba(255,255,255,0.12)] text-[#9ca1ab] hover:text-[#f3f4f6] transition-colors"
								title="Copy API key"
							>
								{copied ? (
									<CheckCircle2 className="w-4 h-4 text-emerald-400" />
								) : (
									<Copy className="w-4 h-4" />
								)}
							</button>
						)}
					</div>
				) : (
					<p className="text-xs text-[#9ca1ab]">
						No API key configured yet. Generate one to get started.
					</p>
				)}
			</div>

			{/* Last sync — prominent indicator */}
			<div className="flex items-center gap-3 p-3 bg-[#101114] rounded-lg border border-[rgba(255,255,255,0.08)]">
				<div className="flex items-center justify-center w-8 h-8 rounded-lg bg-emerald-500/10 shrink-0">
					<Smartphone className="w-4 h-4 text-emerald-400" />
				</div>
				<div className="min-w-0 flex-1">
					<p className="text-[10px] font-semibold uppercase tracking-wider text-[#9ca1ab]">
						Last Successful Sync
					</p>
					{status.lastSyncAt ? (
						<p className="text-sm font-medium text-[#f3f4f6]">
							{utcToLocaleString(status.lastSyncAt)}
						</p>
					) : (
						<p className="text-sm text-[#9ca1ab]">No data received yet</p>
					)}
				</div>
				{status.lastSyncAt && (
					<span
						title="Data received"
						className="w-2 h-2 rounded-full bg-emerald-400 shrink-0"
					/>
				)}
			</div>

			{/* Setup instructions */}
			{status.configured && (
				<div className="flex flex-col gap-2 p-3 bg-[#101114] rounded-lg border border-[rgba(255,255,255,0.08)]">
					<span className="text-xs font-semibold text-[#d5d8de]">
						iPhone App Setup
					</span>
					<ol className="text-xs text-[#9ca1ab] list-decimal list-inside space-y-1">
						<li>
							Open Health Auto Export → Automations → New Automation → REST API
						</li>
						<li>Name: Fit Analyzer</li>
						<li>
							URL:{" "}
							<span className="font-mono text-[#b6d2ff]">
								https://fit.schmid-felix.de/api/health-auto-export
							</span>
						</li>
						<li>
							HTTP Header:{" "}
							<span className="font-mono text-[#b6d2ff]">
								X-API-Key: {shownKey}
							</span>
						</li>
						<li>Data Type: Health Metrics</li>
						<li>
							Metrics: RHR, HRV, Respiratory Rate, SpO2, Body Temperature, Sleep
						</li>
						<li>Format: JSON, Version 2, Aggregation: ON</li>
						<li>
							Date Range: Since last sync (or Last 365 days for first run)
						</li>
						<li>Batch Requests: ON</li>
					</ol>
				</div>
			)}

			{/* Actions */}
			<div className="flex items-center justify-between gap-3 pt-1 border-t border-[rgba(255,255,255,0.08)]">
				<div className="flex gap-2">
					<AnimatedButton
						onClick={handleGenerateKey}
						disabled={busy}
						className="flex items-center gap-2 px-3 py-2 text-xs font-medium text-[#b6d2ff] bg-[#6aa6ff]/10 hover:bg-[#6aa6ff]/20 border border-[#6aa6ff]/20 hover:border-[#6aa6ff]/40 rounded-xl transition-[color,background-color,border-color] duration-200 cursor-pointer disabled:opacity-50"
					>
						{isRunning("generate") ? (
							<Loader2 className="w-3.5 h-3.5 animate-spin" />
						) : (
							<RefreshCw className="w-3.5 h-3.5" />
						)}
						{shownKey ? "Regenerate Key" : "Generate Key"}
					</AnimatedButton>

					{status.configured && (
						<AnimatedButton
							onClick={() => setConfirmingClear(true)}
							disabled={busy}
							className="flex items-center gap-2 px-3 py-2 text-xs font-medium text-red-400 bg-red-500/10 hover:bg-red-500/20 border border-red-500/20 hover:border-red-500/40 rounded-xl transition-[color,background-color,border-color] duration-200 cursor-pointer disabled:opacity-50"
						>
							{isRunning("clear") ? (
								<Loader2 className="w-3.5 h-3.5 animate-spin" />
							) : (
								<Trash2 className="w-3.5 h-3.5" />
							)}
							Clear
						</AnimatedButton>
					)}
				</div>
			</div>
		</SettingsSection>
	);
}
