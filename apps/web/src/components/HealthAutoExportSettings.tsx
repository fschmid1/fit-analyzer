import type {
	HealthAutoExportSettings as HaeSettingsData,
	HealthSource,
} from "@fit-analyzer/shared";
import {
	AlertCircle,
	CheckCircle2,
	Copy,
	Heart,
	Loader2,
	RefreshCw,
	Shield,
	Smartphone,
	Trash2,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import {
	clearHaeSettings,
	fetchHaeStatus,
	generateHaeKey,
	updateHealthSource,
} from "../lib/api";
import { AnimatedButton } from "./AnimatedButton";
import { SettingsCard } from "./SettingsCard";

/** Parse an ISO or SQLite datetime string as UTC, then format to local locale. */
function utcToLocaleString(dateStr: string): string {
	const d = dateStr.endsWith("Z") ? new Date(dateStr) : new Date(`${dateStr}Z`);
	return d.toLocaleString();
}

export function HealthAutoExportSettings() {
	const [settings, setSettings] = useState<HaeSettingsData | null>(null);
	const [loading, setLoading] = useState(true);
	const [generating, setGenerating] = useState(false);
	const [clearing, setClearing] = useState(false);
	const [notification, setNotification] = useState<{
		type: "success" | "error";
		message: string;
	} | null>(null);
	const [copied, setCopied] = useState(false);
	const copyTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

	useEffect(() => {
		fetchHaeStatus()
			.then((data) => {
				setSettings({
					apiKey: data.configured ? "••••••••" : null,
					configured: data.configured,
					healthSource: data.healthSource ?? "openwearables",
					lastSyncAt: data.lastSyncAt ?? null,
				});
			})
			.catch((error) => {
				setSettings({
					apiKey: null,
					configured: false,
					healthSource: "openwearables",
					lastSyncAt: null,
				});
				setNotification({
					type: "error",
					message:
						error instanceof Error
							? error.message
							: "Failed to load Health Auto Export settings",
				});
			})
			.finally(() => setLoading(false));
	}, []);

	useEffect(() => {
		if (!notification) return;
		const timeoutId = window.setTimeout(() => setNotification(null), 5000);
		return () => window.clearTimeout(timeoutId);
	}, [notification]);

	const handleGenerateKey = async () => {
		setGenerating(true);
		setNotification(null);
		try {
			const { apiKey } = await generateHaeKey();
			setSettings((prev) =>
				prev
					? {
							...prev,
							apiKey,
							configured: true,
						}
					: null,
			);
			setNotification({
				type: "success",
				message: "API key generated. Copy it now — it won’t be shown again.",
			});
		} catch (error) {
			setNotification({
				type: "error",
				message:
					error instanceof Error ? error.message : "Failed to generate API key",
			});
		} finally {
			setGenerating(false);
		}
	};

	const handleClear = async () => {
		if (!confirm("Clear Health Auto Export data and API key?")) return;
		setClearing(true);
		try {
			await clearHaeSettings();
			setSettings({
				apiKey: null,
				configured: false,
				healthSource: "openwearables",
				lastSyncAt: null,
			});
			setNotification({
				type: "success",
				message: "Health Auto Export cleared.",
			});
		} catch (error) {
			setNotification({
				type: "error",
				message:
					error instanceof Error ? error.message : "Failed to clear settings",
			});
		} finally {
			setClearing(false);
		}
	};

	const handleCopyKey = () => {
		if (!settings?.apiKey || settings.apiKey === "••••••••") return;
		navigator.clipboard.writeText(settings.apiKey).catch(() => {});
		setCopied(true);
		if (copyTimeoutRef.current) clearTimeout(copyTimeoutRef.current);
		copyTimeoutRef.current = setTimeout(() => setCopied(false), 2000);
	};

	const handleSourceChange = async (source: HealthSource) => {
		setSettings((prev) => (prev ? { ...prev, healthSource: source } : prev));
		try {
			await updateHealthSource(source);
		} catch (error) {
			setNotification({
				type: "error",
				message:
					error instanceof Error
						? error.message
						: "Failed to update health source",
			});
		}
	};

	return (
		<div className="flex flex-col gap-4">
			{notification && (
				<div
					className={`flex items-center gap-3 px-4 py-3 rounded-xl text-sm font-medium ${
						notification.type === "success"
							? "bg-emerald-500/10 border border-emerald-500/20 text-emerald-400"
							: "bg-red-500/10 border border-red-500/20 text-red-400"
					}`}
				>
					{notification.type === "success" ? (
						<CheckCircle2 className="w-4 h-4 shrink-0" />
					) : (
						<AlertCircle className="w-4 h-4 shrink-0" />
					)}
					{notification.message}
				</div>
			)}

			<SettingsCard
				icon={<Heart className="w-5 h-5 text-emerald-300" />}
				title="Health Auto Export"
				subtitle="Sync Apple Health data via the Health Auto Export app. Provides RHR, sleep, HRV, and more for smarter coaching."
				loading={loading}
			>
				{!loading && settings && (
					<>
						{/* Health Source Selector */}
						<div className="flex flex-col gap-2">
							<span className="text-xs font-medium text-[#d4d3c8]">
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
										onClick={() =>
											handleSourceChange(option.value as HealthSource)
										}
										className={`px-3 py-1.5 text-xs font-medium rounded-lg transition-colors ${
											settings.healthSource === option.value
												? "bg-[#c5e86c]/20 text-[#d9f0a3] border border-[#c5e86c]/30"
												: "bg-[#121311] text-[#a5a499] border border-[rgba(255,255,255,0.10)] hover:text-[#d4d3c8]"
										}`}
									>
										{option.label}
									</button>
								))}
							</div>
							<p className="text-xs text-[#77766c]">
								{settings.healthSource === "auto"
									? "Uses whichever source has the most recent data."
									: settings.healthSource === "health_auto_export"
										? "Data will be pulled from Health Auto Export."
										: "Data will be pulled from OpenWearables."}
							</p>
						</div>

						{/* API Key */}
						<div className="flex flex-col gap-2">
							<span className="text-xs font-medium text-[#d4d3c8]">
								API Key
							</span>
							{settings.apiKey ? (
								<div className="flex items-center gap-2">
									<div className="flex items-center gap-2 flex-1 px-3 py-2 text-sm bg-[#121311] border border-[rgba(255,255,255,0.12)] text-[#f1f0ea] rounded-xl">
										<Shield className="w-4 h-4 text-[#c5e86c] shrink-0" />
										<span className="font-mono text-xs">{settings.apiKey}</span>
									</div>
									{settings.apiKey !== "••••••••" && (
										<button
											type="button"
											onClick={handleCopyKey}
											className="p-2 rounded-lg bg-[#121311] border border-[rgba(255,255,255,0.12)] text-[#a5a499] hover:text-[#f1f0ea] transition-colors"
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
								<p className="text-xs text-[#a5a499]">
									No API key configured yet. Generate one to get started.
								</p>
							)}
						</div>

						{/* Last sync — prominent indicator */}
						<div className="flex items-center gap-3 p-3 bg-[#121311] rounded-lg border border-[rgba(255,255,255,0.08)]">
							<div className="flex items-center justify-center w-8 h-8 rounded-lg bg-emerald-500/10 shrink-0">
								<Smartphone className="w-4 h-4 text-emerald-400" />
							</div>
							<div className="min-w-0 flex-1">
								<p className="text-[10px] font-semibold uppercase tracking-wider text-[#a5a499]">
									Last Successful Sync
								</p>
								{settings.lastSyncAt ? (
									<p className="text-sm font-medium text-[#f1f0ea]">
										{utcToLocaleString(settings.lastSyncAt)}
									</p>
								) : (
									<p className="text-sm text-[#a5a499]">No data received yet</p>
								)}
							</div>
							{settings.lastSyncAt && (
								<span
									title="Data received"
									className="w-2 h-2 rounded-full bg-emerald-400 shrink-0"
								/>
							)}
						</div>

						{/* Setup instructions */}
						{settings.configured && (
							<div className="flex flex-col gap-2 p-3 bg-[#121311] rounded-lg border border-[rgba(255,255,255,0.08)]">
								<span className="text-xs font-semibold text-[#d4d3c8]">
									iPhone App Setup
								</span>
								<ol className="text-xs text-[#a5a499] list-decimal list-inside space-y-1">
									<li>
										Open Health Auto Export → Automations → New Automation →
										REST API
									</li>
									<li>Name: Fit Analyzer</li>
									<li>
										URL:{" "}
										<span className="font-mono text-[#d9f0a3]">
											https://fit.schmid-felix.de/api/health-auto-export
										</span>
									</li>
									<li>
										HTTP Header:{" "}
										<span className="font-mono text-[#d9f0a3]">
											X-API-Key:{" "}
											{settings.apiKey === "••••••••"
												? "••••••••"
												: settings.apiKey}
										</span>
									</li>
									<li>Data Type: Health Metrics</li>
									<li>
										Metrics: RHR, HRV, Respiratory Rate, SpO2, Body Temperature,
										Sleep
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
									disabled={generating}
									className="flex items-center gap-2 px-3 py-2 text-xs font-medium text-[#d9f0a3] bg-[#c5e86c]/10 hover:bg-[#c5e86c]/20 border border-[#c5e86c]/20 hover:border-[#c5e86c]/40 rounded-xl transition-[color,background-color,border-color] duration-200 cursor-pointer disabled:opacity-50"
								>
									{generating ? (
										<Loader2 className="w-3.5 h-3.5 animate-spin" />
									) : (
										<RefreshCw className="w-3.5 h-3.5" />
									)}
									{settings.apiKey ? "Regenerate Key" : "Generate Key"}
								</AnimatedButton>

								{settings.configured && (
									<AnimatedButton
										onClick={handleClear}
										disabled={clearing}
										className="flex items-center gap-2 px-3 py-2 text-xs font-medium text-red-400 bg-red-500/10 hover:bg-red-500/20 border border-red-500/20 hover:border-red-500/40 rounded-xl transition-[color,background-color,border-color] duration-200 cursor-pointer disabled:opacity-50"
									>
										{clearing ? (
											<Loader2 className="w-3.5 h-3.5 animate-spin" />
										) : (
											<Trash2 className="w-3.5 h-3.5" />
										)}
										Clear
									</AnimatedButton>
								)}
							</div>
						</div>
					</>
				)}
			</SettingsCard>
		</div>
	);
}
