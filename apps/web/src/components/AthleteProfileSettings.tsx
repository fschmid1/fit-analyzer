import { Calendar, Clock, Flame, Heart, MapPin } from "lucide-react";
import { useEffect, useState } from "react";
import type { AthleteProfile } from "@fit-analyzer/shared";
import {
	type AthleteEstimatesResponse,
	fetchAthleteEstimates,
} from "../lib/api";
import {
	isSameProfile,
	type ProfileEdits,
	settleProfileEdits,
} from "../lib/profileDraft";
import { notifyProfileChanged } from "../lib/profileStore";
import { useSettings } from "../lib/settingsContext";
import {
	SaveButton,
	SettingsSection,
	useSettingsAction,
} from "../pages/settings/settingsShared";

const FOCUS_OPTIONS = [
	"endurance",
	"threshold",
	"vo2max",
	"sprint",
	"climbing",
	"time-trial",
	"recovery",
];

const NO_ESTIMATES: AthleteEstimatesResponse = {
	inferredLocation: null,
	estimatedFtp: null,
	estimatedMaxHr: null,
};

export function AthleteProfileSettings() {
	const { data, loading, error } = useSettings();
	const [estimates, setEstimates] = useState<AthleteEstimatesResponse | null>(
		null,
	);

	useEffect(() => {
		fetchAthleteEstimates()
			.then(setEstimates)
			.catch((err) => {
				// Estimates only prefill empty fields; the profile works without.
				console.error("Failed to load athlete estimates:", err);
				setEstimates(NO_ESTIMATES);
			});
	}, []);

	return (
		<SettingsSection
			loading={loading || estimates === null}
			error={error?.message}
		>
			{data && estimates && (
				<AthleteProfileForm
					profile={data.athleteProfile}
					estimates={estimates}
				/>
			)}
		</SettingsSection>
	);
}

function AthleteProfileForm({
	profile,
	estimates,
}: {
	profile: AthleteProfile;
	estimates: AthleteEstimatesResponse;
}) {
	const { save } = useSettings();
	const { notification, run, isRunning } = useSettingsAction();
	const [edits, setEdits] = useState<ProfileEdits>({});
	// Estimates are offered until the first save: after that, an empty field is
	// the athlete's choice.
	const [prefill, setPrefill] = useState(true);
	const { inferredLocation } = estimates;

	const draft: AthleteProfile = {
		...profile,
		...(prefill && {
			ftp: profile.ftp ?? estimates.estimatedFtp,
			maxHr: profile.maxHr ?? estimates.estimatedMaxHr,
			location: profile.location ?? inferredLocation,
		}),
		...edits,
	};

	const edit = (change: ProfileEdits) =>
		setEdits((prev) => ({ ...prev, ...change }));

	const handleSave = () =>
		run("save", async () => {
			await save(draft);
			setEdits((current) => settleProfileEdits(current, draft));
			setPrefill(false);
			notifyProfileChanged();
			return "Athlete profile updated.";
		});

	const toggleFocus = (area: string) =>
		edit({
			focusAreas: draft.focusAreas.includes(area)
				? draft.focusAreas.filter((f) => f !== area)
				: [...draft.focusAreas, area],
		});

	return (
		<SettingsSection notification={notification}>
			<div className="grid grid-cols-2 gap-3">
				<div className="flex flex-col gap-1.5">
					<span className="flex items-center gap-1.5 text-xs font-medium text-[#d5d8de]">
						<Flame className="w-3 h-3 text-[#6aa6ff]" />
						FTP (W)
					</span>
					<input
						type="number"
						min={0}
						value={draft.ftp ?? ""}
						onChange={(e) =>
							edit({ ftp: e.target.value ? Number(e.target.value) : null })
						}
						placeholder={
							estimates.estimatedFtp != null
								? `${estimates.estimatedFtp} (estimated)`
								: "e.g. 265"
						}
						className="w-full px-3 py-2 text-sm bg-[#101114] border border-[rgba(255,255,255,0.12)] rounded-lg text-[#f3f4f6] placeholder-[#484c55] outline-none focus:border-[#6aa6ff]/40 transition-colors"
					/>
					{profile.ftp == null &&
						estimates.estimatedFtp != null &&
						draft.ftp === estimates.estimatedFtp && (
							<span className="text-[10px] text-[#6f747e]">
								Auto-filled from activity data
							</span>
						)}
				</div>
				<div className="flex flex-col gap-1.5">
					<span className="flex items-center gap-1.5 text-xs font-medium text-[#d5d8de]">
						<Heart className="w-3 h-3 text-[#ef4444]" />
						Max HR (bpm)
					</span>
					<input
						type="number"
						min={0}
						value={draft.maxHr ?? ""}
						onChange={(e) =>
							edit({ maxHr: e.target.value ? Number(e.target.value) : null })
						}
						placeholder={
							estimates.estimatedMaxHr != null
								? `${estimates.estimatedMaxHr} (estimated)`
								: "e.g. 188"
						}
						className="w-full px-3 py-2 text-sm bg-[#101114] border border-[rgba(255,255,255,0.12)] rounded-lg text-[#f3f4f6] placeholder-[#484c55] outline-none focus:border-[#6aa6ff]/40 transition-colors"
					/>
					{profile.maxHr == null &&
						estimates.estimatedMaxHr != null &&
						draft.maxHr === estimates.estimatedMaxHr && (
							<span className="text-[10px] text-[#6f747e]">
								Auto-filled from activity data
							</span>
						)}
				</div>
				<div className="flex flex-col gap-1.5">
					<span className="flex items-center gap-1.5 text-xs font-medium text-[#d5d8de]">
						<Clock className="w-3 h-3 text-[#06b6d4]" />
						Hours/week
					</span>
					<input
						type="number"
						min={0}
						step={0.5}
						value={draft.weeklyHours ?? ""}
						onChange={(e) =>
							edit({
								weeklyHours: e.target.value ? Number(e.target.value) : null,
							})
						}
						placeholder="e.g. 8"
						className="w-full px-3 py-2 text-sm bg-[#101114] border border-[rgba(255,255,255,0.12)] rounded-lg text-[#f3f4f6] placeholder-[#484c55] outline-none focus:border-[#6aa6ff]/40 transition-colors"
					/>
				</div>
				<div className="flex flex-col gap-1.5">
					<span className="flex items-center gap-1.5 text-xs font-medium text-[#d5d8de]">
						<Calendar className="w-3 h-3 text-[#2dd4bf]" />
						Goal event date
					</span>
					<input
						type="date"
						value={draft.goalEventDate ?? ""}
						onChange={(e) => edit({ goalEventDate: e.target.value || null })}
						className="w-full px-3 py-2 text-sm bg-[#101114] border border-[rgba(255,255,255,0.12)] rounded-lg text-[#f3f4f6] placeholder-[#484c55] outline-none focus:border-[#6aa6ff]/40 transition-colors [color-scheme:dark]"
					/>
				</div>
			</div>

			<div className="flex flex-col gap-1.5">
				<span className="flex items-center gap-1.5 text-xs font-medium text-[#d5d8de]">
					<MapPin className="w-3 h-3 text-[#f59e0b]" />
					Location
				</span>
				<input
					type="text"
					value={draft.location ?? ""}
					onChange={(e) => edit({ location: e.target.value || null })}
					placeholder="e.g. Boulder, CO"
					className="w-full px-3 py-2 text-sm bg-[#101114] border border-[rgba(255,255,255,0.12)] rounded-lg text-[#f3f4f6] placeholder-[#484c55] outline-none focus:border-[#6aa6ff]/40 transition-colors"
				/>
				{profile.location == null && prefill && inferredLocation && (
					<div className="flex items-center justify-between gap-2">
						<span className="text-[10px] text-[#6f747e]">
							Inferred: {inferredLocation}
						</span>
						<button
							type="button"
							onClick={() => edit({ location: inferredLocation })}
							className="text-[10px] text-[#a3c6ff] hover:text-[#b6d2ff] transition-colors cursor-pointer"
						>
							Use inferred location
						</button>
					</div>
				)}
			</div>

			<div className="flex flex-col gap-1.5">
				<span className="text-xs font-medium text-[#d5d8de]">
					Goal event name
				</span>
				<input
					type="text"
					value={draft.goalEventName ?? ""}
					onChange={(e) => edit({ goalEventName: e.target.value || null })}
					placeholder="e.g. Gran Fondo Whistler"
					className="w-full px-3 py-2 text-sm bg-[#101114] border border-[rgba(255,255,255,0.12)] rounded-lg text-[#f3f4f6] placeholder-[#484c55] outline-none focus:border-[#6aa6ff]/40 transition-colors"
				/>
			</div>

			<div className="flex flex-col gap-1.5">
				<span className="text-xs font-medium text-[#d5d8de]">
					Goal description
				</span>
				<input
					type="text"
					value={draft.goalDescription ?? ""}
					onChange={(e) => edit({ goalDescription: e.target.value || null })}
					placeholder="e.g. Complete in under 5 hours"
					className="w-full px-3 py-2 text-sm bg-[#101114] border border-[rgba(255,255,255,0.12)] rounded-lg text-[#f3f4f6] placeholder-[#484c55] outline-none focus:border-[#6aa6ff]/40 transition-colors"
				/>
			</div>

			<div className="flex flex-col gap-1.5">
				<span className="text-xs font-medium text-[#d5d8de]">Focus areas</span>
				<div className="flex flex-wrap gap-1.5">
					{FOCUS_OPTIONS.map((area) => {
						const active = draft.focusAreas.includes(area);
						return (
							<button
								key={area}
								type="button"
								onClick={() => toggleFocus(area)}
								className={`px-2.5 py-1 text-xs font-medium rounded-lg border transition-all duration-200 cursor-pointer ${
									active
										? "bg-[#6aa6ff]/20 border-[#6aa6ff]/40 text-[#b6d2ff]"
										: "bg-[#101114] border-[rgba(255,255,255,0.10)] text-[#8a8f99] hover:border-[rgba(255,255,255,0.16)] hover:text-[#9ca1ab]"
								}`}
							>
								{area}
							</button>
						);
					})}
				</div>
			</div>

			<div className="flex items-center justify-end gap-2 pt-1 border-t border-[rgba(255,255,255,0.08)]">
				<SaveButton
					onClick={handleSave}
					saving={isRunning("save")}
					disabled={isSameProfile(draft, profile)}
				/>
			</div>
		</SettingsSection>
	);
}
