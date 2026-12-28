import {
	CalendarDays,
	ExternalLink,
	Link2,
	Link2Off,
	Loader2,
} from "lucide-react";
import { connectGoogleCalendar, disconnectGoogleCalendar } from "../lib/api";
import { useIntegration } from "../pages/settings/integrationsStatus";
import {
	SettingsSection,
	useSettingsAction,
} from "../pages/settings/settingsShared";
import { AnimatedButton } from "./AnimatedButton";
import { TrainingTimezoneField } from "./TrainingTimezoneField";

/**
 * Training calendar connection card. Connect captures the browser timezone and
 * the callback creates the dedicated Training calendar. This is a Plan target:
 * the plan of record on its own, or a projection of the intervals.icu plan when
 * both are connected (ADR-0005).
 */
export function GoogleCalendarConnect() {
	const { status, loading, error, setStatus } = useIntegration("calendar");
	const { notification, run, isRunning } = useSettingsAction();
	const disconnecting = isRunning("disconnect");

	const handleDisconnect = () =>
		run("disconnect", async () => {
			await disconnectGoogleCalendar();
			setStatus({
				connected: false,
				calendarId: null,
				timezone: null,
				calendarUrl: null,
			});
			return "Disconnected. Your Training calendar and its events were left in place.";
		});

	return (
		<SettingsSection
			loading={loading}
			error={error}
			notification={notification}
		>
			{!status?.connected ? (
				<>
					<p className="text-xs text-[#9ca1ab]">
						Let the coach schedule your planned workouts on a dedicated
						"Training" calendar in your Google account. Google will show an
						unverified-app warning — choose "Advanced → Go to fit-analyzer" to
						continue.
					</p>
					<AnimatedButton
						onClick={connectGoogleCalendar}
						className="flex items-center justify-center gap-2 w-full px-4 py-2.5 text-sm font-medium text-white bg-[#4285f4] hover:bg-[#3367d6] rounded-xl transition-colors duration-200 cursor-pointer"
					>
						<Link2 className="w-4 h-4" />
						Connect Google Calendar
					</AnimatedButton>
				</>
			) : (
				<div className="flex flex-col gap-3">
					<div className="flex items-center gap-2 text-xs text-[#9ca1ab]">
						<CalendarDays className="w-3.5 h-3.5 shrink-0" />
						<span>
							Planned workouts land on your Training calendar. If intervals.icu
							is also connected it is the plan of record, and this calendar is
							refreshed from it.
						</span>
					</div>

					<TrainingTimezoneField />

					{status.calendarUrl && (
						<a
							href={status.calendarUrl}
							target="_blank"
							rel="noreferrer"
							className="flex items-center gap-1.5 text-xs text-[#b6d2ff] hover:text-[#a3c6ff] transition-colors duration-200 w-fit"
						>
							<ExternalLink className="w-3.5 h-3.5" />
							Open Training calendar
						</a>
					)}

					<div className="pt-1 border-t border-[rgba(255,255,255,0.08)]">
						<AnimatedButton
							onClick={handleDisconnect}
							disabled={disconnecting}
							className="flex items-center gap-1.5 text-xs text-[#9ca1ab] hover:text-red-400 transition-colors duration-200 cursor-pointer disabled:opacity-50"
						>
							{disconnecting ? (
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
