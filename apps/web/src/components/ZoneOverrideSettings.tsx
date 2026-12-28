import { useEffect, useState } from "react";
import type {
	ZoneRange,
	ZonesResponse,
	ZoneOverride,
} from "@fit-analyzer/shared";
import {
	POWER_ZONE_BANDS,
	HR_ZONE_BANDS,
	formatZoneRange,
} from "@fit-analyzer/shared";
import { RotateCcw } from "lucide-react";
import {
	fetchZones,
	resetZoneOverrides,
	updateZoneOverrides,
} from "../lib/api";
import {
	notifyProfileChanged,
	subscribeProfileChanged,
} from "../lib/profileStore";
import {
	SaveButton,
	SettingsSection,
	useSettingsAction,
} from "../pages/settings/settingsShared";

interface DraftZone {
	name: string;
	lower: string;
	upper: string;
}

function toDraft(zones: ZoneRange[]): DraftZone[] {
	return zones.map((z) => ({
		name: z.name,
		lower: String(z.lower),
		upper: z.upper === Number.POSITIVE_INFINITY ? "" : String(z.upper),
	}));
}

function fromDraft(draft: DraftZone[]): ZoneOverride[] {
	return draft.map((z) => ({
		name: z.name,
		lower: Number(z.lower) || 0,
		upper: z.upper.trim() === "" ? Number.POSITIVE_INFINITY : Number(z.upper),
	}));
}

export function ZoneOverrideSettings() {
	const [zones, setZones] = useState<ZonesResponse | null>(null);
	const [loading, setLoading] = useState(true);
	const [error, setError] = useState<string | null>(null);
	const [editing, setEditing] = useState(false);
	const [powerDraft, setPowerDraft] = useState<DraftZone[]>([]);
	const [hrDraft, setHrDraft] = useState<DraftZone[]>([]);
	const { notification, run, busy, isRunning } = useSettingsAction();

	const [version, setVersion] = useState(0);

	useEffect(() => {
		return subscribeProfileChanged(() => setVersion((v) => v + 1));
	}, []);

	// biome-ignore lint/correctness/useExhaustiveDependencies: version is intentionally included to re-fetch on profile change notifications
	useEffect(() => {
		let cancelled = false;
		(async () => {
			try {
				const data = await fetchZones();
				if (!cancelled) {
					setZones(data);
					setError(null);
				}
			} catch (err) {
				if (!cancelled) {
					setError(err instanceof Error ? err.message : "Failed to load zones");
				}
			} finally {
				if (!cancelled) setLoading(false);
			}
		})();
		return () => {
			cancelled = true;
		};
	}, [version]);

	const hasOverrides =
		(zones?.powerZonesOverridden || zones?.hrZonesOverridden) ?? false;

	const startEditing = () => {
		if (!zones) return;
		setPowerDraft(toDraft(zones.powerZones));
		setHrDraft(toDraft(zones.hrZones));
		setEditing(true);
	};

	const cancelEditing = () => {
		setEditing(false);
		setPowerDraft([]);
		setHrDraft([]);
	};

	const handleSave = () =>
		run("save", async () => {
			setZones(
				await updateZoneOverrides({
					powerZones: fromDraft(powerDraft),
					hrZones: fromDraft(hrDraft),
				}),
			);
			setEditing(false);
			notifyProfileChanged();
			return "Custom zones saved.";
		});

	const handleReset = () =>
		run("reset", async () => {
			setZones(await resetZoneOverrides());
			setEditing(false);
			notifyProfileChanged();
			return "Zones reset to derived defaults.";
		});

	return (
		<SettingsSection
			loading={loading}
			error={zones ? null : error}
			notification={notification}
		>
			{zones && (
				<>
					{zones.source === "none" &&
						zones.powerZones.length === 0 &&
						zones.hrZones.length === 0 && (
							<p className="text-sm text-[#6f747e]">
								Set FTP and max HR in your athlete profile to derive zones.
							</p>
						)}

					{editing ? (
						<div className="flex flex-col gap-4">
							<ZoneEditor
								title="Power zones (W)"
								draft={powerDraft}
								onChange={setPowerDraft}
							/>
							<ZoneEditor
								title="Heart rate zones (bpm)"
								draft={hrDraft}
								onChange={setHrDraft}
							/>
							<div className="flex items-center justify-end gap-2 pt-1 border-t border-[rgba(255,255,255,0.08)]">
								<button
									type="button"
									onClick={cancelEditing}
									className="px-3 py-1.5 text-xs text-[#9ca1ab] hover:text-[#b6d2ff] rounded-lg hover:bg-[#272a31] transition-colors cursor-pointer"
								>
									Cancel
								</button>
								<SaveButton onClick={handleSave} saving={isRunning("save")}>
									Save zones
								</SaveButton>
							</div>
						</div>
					) : (
						<div className="flex flex-col gap-4">
							<ZoneDisplay
								title="Power zones (W)"
								zones={zones.powerZones}
								bands={POWER_ZONE_BANDS}
								overridden={zones.powerZonesOverridden}
							/>
							<ZoneDisplay
								title="Heart rate zones (bpm)"
								zones={zones.hrZones}
								bands={HR_ZONE_BANDS}
								overridden={zones.hrZonesOverridden}
							/>
							<div className="flex items-center justify-end gap-2 pt-1 border-t border-[rgba(255,255,255,0.08)]">
								{hasOverrides && (
									<button
										type="button"
										onClick={handleReset}
										disabled={busy}
										className="flex items-center gap-1.5 px-3 py-1.5 text-xs text-amber-400 hover:text-amber-300 bg-amber-500/5 hover:bg-amber-500/10 border border-amber-500/20 rounded-lg transition-colors cursor-pointer disabled:opacity-50"
									>
										<RotateCcw className="w-3 h-3" />
										Reset to derived
									</button>
								)}
								<SaveButton
									onClick={startEditing}
									saving={false}
									disabled={busy || zones.source === "none"}
								>
									Edit zones
								</SaveButton>
							</div>
						</div>
					)}
				</>
			)}
		</SettingsSection>
	);
}

function ZoneDisplay({
	title,
	zones,
	bands,
	overridden,
}: {
	title: string;
	zones: ZoneRange[];
	bands: readonly { name: string }[];
	overridden: boolean;
}) {
	if (zones.length === 0) return null;
	return (
		<div className="flex flex-col gap-1.5">
			<div className="flex items-center gap-2">
				<span className="text-xs font-medium text-[#d5d8de]">{title}</span>
				{overridden && (
					<span className="text-[10px] text-amber-400 bg-amber-500/10 border border-amber-500/20 px-1.5 py-0.5 rounded">
						Custom
					</span>
				)}
			</div>
			<div className="grid grid-cols-2 sm:grid-cols-3 gap-x-3 gap-y-0.5">
				{zones.map((z, i) => {
					const band = bands[i];
					return (
						<div key={z.name} className="flex items-center gap-1.5 text-[11px]">
							<span className="text-[#8a8f99] truncate w-24">
								{band?.name ?? z.name}
							</span>
							<span className="text-[#b6d2ff] tabular-nums ml-auto whitespace-nowrap">
								{formatZoneRange(z, "")}
							</span>
						</div>
					);
				})}
			</div>
		</div>
	);
}

function ZoneEditor({
	title,
	draft,
	onChange,
}: {
	title: string;
	draft: DraftZone[];
	onChange: (next: DraftZone[]) => void;
}) {
	if (draft.length === 0) return null;
	return (
		<div className="flex flex-col gap-1.5">
			<span className="text-xs font-medium text-[#d5d8de]">{title}</span>
			<div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
				{draft.map((z, i) => (
					<div key={z.name} className="flex items-center gap-1.5">
						<span className="text-[11px] text-[#8a8f99] w-24 shrink-0 truncate">
							{z.name}
						</span>
						<input
							type="number"
							min={0}
							value={z.lower}
							onChange={(e) => {
								const next = [...draft];
								next[i] = { ...next[i], lower: e.target.value };
								onChange(next);
							}}
							placeholder="lower"
							className="w-16 px-2 py-1 text-[11px] bg-[#101114] border border-[rgba(255,255,255,0.12)] rounded text-[#f3f4f6] placeholder-[#484c55] outline-none focus:border-[#6aa6ff]/40"
						/>
						<span className="text-[11px] text-[#484c55]">–</span>
						<input
							type="number"
							min={0}
							value={z.upper}
							onChange={(e) => {
								const next = [...draft];
								next[i] = { ...next[i], upper: e.target.value };
								onChange(next);
							}}
							placeholder="∞"
							className="w-16 px-2 py-1 text-[11px] bg-[#101114] border border-[rgba(255,255,255,0.12)] rounded text-[#f3f4f6] placeholder-[#484c55] outline-none focus:border-[#6aa6ff]/40"
						/>
					</div>
				))}
			</div>
		</div>
	);
}
