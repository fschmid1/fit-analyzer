import { useState } from "react";
import type { IgpsportSyncResult } from "@fit-analyzer/shared";
import {
	AlertCircle,
	KeyRound,
	Link2Off,
	Loader2,
	RefreshCw,
} from "lucide-react";
import {
	connectIgpsport,
	disconnectIgpsport,
	fetchIgpsportStatus,
	syncIgpsportNow,
} from "../lib/api";
import { utcToLocaleString } from "../lib/formatters";
import { useIntegration } from "../pages/settings/integrationsStatus";
import {
	type SettingsNotification,
	SettingsSection,
	useSettingsAction,
} from "../pages/settings/settingsShared";
import { AnimatedButton } from "./AnimatedButton";

const INPUT_CLASS =
	"px-3 py-2 text-xs bg-[#101114] border border-[rgba(255,255,255,0.12)] text-[#f3f4f6] rounded-xl focus:outline-none focus:border-[rgba(255,255,255,0.25)]";

function describeSync(result: IgpsportSyncResult): SettingsNotification {
	const parts = [
		result.created && `${result.created} added`,
		result.updated && `${result.updated} updated`,
		result.removed && `${result.removed} removed`,
		result.unchanged && `${result.unchanged} unchanged`,
	].filter(Boolean);
	const lines = [
		parts.length > 0
			? `Workouts on iGPSPORT: ${parts.join(", ")}.`
			: "No structured rides planned in the next 7 days.",
	];
	if (result.unsupported.length > 0) {
		lines.push(
			`Left out, no usable structured steps: ${result.unsupported.join(", ")}.`,
		);
	}
	if (result.errors.length > 0) {
		lines.push(`Failed: ${result.errors.join("; ")}`);
	}
	return {
		type: result.errors.length > 0 ? "error" : "success",
		message: lines.join(" "),
		sticky: result.unsupported.length + result.errors.length > 0,
	};
}

/**
 * iGPSPORT connection card: mirrors the coming week of intervals.icu rides to
 * the athlete's bike computer (ADR-0012).
 */
export function IgpsportConnect() {
	const { status, loading, error, setStatus } = useIntegration("igpsport");
	const { status: intervals } = useIntegration("intervalsIcu");
	const { notification, run, isRunning, busy } = useSettingsAction();
	const [username, setUsername] = useState("");
	const [password, setPassword] = useState("");

	const sync = async () => {
		try {
			return describeSync(await syncIgpsportNow());
		} finally {
			setStatus(await fetchIgpsportStatus());
		}
	};

	const handleConnect = () =>
		run("connect", async () => {
			setStatus(await connectIgpsport({ username: username.trim(), password }));
			setPassword("");
			return sync();
		});

	const handleDisconnect = () =>
		run("disconnect", async () => {
			await disconnectIgpsport();
			setStatus(await fetchIgpsportStatus());
			return "Disconnected. Workouts already on iGPSPORT were left in place.";
		});

	const needsSignIn = !status?.connected || status.credentialsValid === false;

	return (
		<SettingsSection
			loading={loading}
			error={error}
			notification={notification}
		>
			<p className="text-xs text-[#9ca1ab]">
				Rides planned on intervals.icu for the next 7 days are kept in your
				iGPSPORT workout library. Changes are picked up every few minutes, and
				past or cancelled workouts are removed. Your own iGPSPORT workouts are
				never touched.
			</p>

			{intervals?.connected === false && (
				<div className="flex items-start gap-2 text-xs text-amber-300 bg-amber-500/10 border border-amber-500/20 rounded-xl px-3 py-2">
					<AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
					Connect intervals.icu first: that is where the plan is read from.
				</div>
			)}

			{status?.lastError && (
				<div className="flex items-start gap-2 text-xs text-amber-300 bg-amber-500/10 border border-amber-500/20 rounded-xl px-3 py-2">
					<AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
					<span className="min-w-0 break-words">
						Last sync failed: {status.lastError}
					</span>
				</div>
			)}

			{needsSignIn && (
				<form
					className="flex flex-col gap-4"
					onSubmit={(e) => {
						e.preventDefault();
						void handleConnect();
					}}
				>
					<div className="flex flex-col gap-1.5">
						<label
							htmlFor="igpsport-username"
							className="text-xs font-medium text-[#f3f4f6]"
						>
							iGPSPORT email
						</label>
						<input
							id="igpsport-username"
							type="email"
							autoComplete="off"
							required
							value={username}
							onChange={(e) => setUsername(e.target.value)}
							className={INPUT_CLASS}
						/>
					</div>
					<div className="flex flex-col gap-1.5">
						<label
							htmlFor="igpsport-password"
							className="text-xs font-medium text-[#f3f4f6]"
						>
							iGPSPORT password
						</label>
						<input
							id="igpsport-password"
							type="password"
							autoComplete="off"
							required
							value={password}
							onChange={(e) => setPassword(e.target.value)}
							className={INPUT_CLASS}
						/>
						<p className="text-[11px] text-[#8a8f99]">
							iGPSPORT has no API keys, so this server stores your password to
							sign in for you.
						</p>
					</div>
					<AnimatedButton
						type="submit"
						disabled={busy || intervals?.connected === false}
						className="flex items-center justify-center gap-2 w-full px-4 py-2.5 text-sm font-medium text-white bg-[#0ea5e9] hover:bg-[#0284c7] rounded-xl transition-colors duration-200 cursor-pointer disabled:opacity-50"
					>
						{isRunning("connect") ? (
							<Loader2 className="w-4 h-4 animate-spin" />
						) : (
							<KeyRound className="w-4 h-4" />
						)}
						{isRunning("connect") ? "Connecting…" : "Connect iGPSPORT"}
					</AnimatedButton>
				</form>
			)}

			{status?.connected && (
				<div className="flex flex-col gap-3">
					{status.lastSyncAt && (
						<p className="text-[11px] text-[#8a8f99]">
							Last sync: {utcToLocaleString(status.lastSyncAt)}
						</p>
					)}
					{!needsSignIn && (
						<AnimatedButton
							onClick={() => run("sync", sync)}
							disabled={busy}
							className="flex items-center self-start gap-1.5 px-3 py-1.5 text-xs font-medium text-[#bae6fd] bg-[#0ea5e9]/10 hover:bg-[#0ea5e9]/20 border border-[#0ea5e9]/20 rounded-xl transition-colors duration-200 cursor-pointer disabled:opacity-50"
						>
							{isRunning("sync") ? (
								<Loader2 className="w-3.5 h-3.5 animate-spin" />
							) : (
								<RefreshCw className="w-3.5 h-3.5" />
							)}
							{isRunning("sync") ? "Syncing…" : "Sync now"}
						</AnimatedButton>
					)}
					<div className="pt-1 border-t border-[rgba(255,255,255,0.08)]">
						<AnimatedButton
							onClick={handleDisconnect}
							disabled={busy}
							className="flex items-center gap-1.5 text-xs text-[#9ca1ab] hover:text-red-400 transition-colors duration-200 cursor-pointer disabled:opacity-50"
						>
							{isRunning("disconnect") ? (
								<Loader2 className="w-3 h-3 animate-spin" />
							) : (
								<Link2Off className="w-3 h-3" />
							)}
							Disconnect
						</AnimatedButton>
					</div>
				</div>
			)}
		</SettingsSection>
	);
}
