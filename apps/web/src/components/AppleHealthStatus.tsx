import { formatDay, utcToLocaleString } from "../lib/formatters";
import { useIntegration } from "../pages/settings/integrationsStatus";
import { SettingsSection } from "../pages/settings/settingsShared";

function Row({ label, value }: { label: string; value: string }) {
	return (
		<div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-0.5">
			<dt className="text-xs text-[#9ca1ab]">{label}</dt>
			<dd className="text-sm font-medium text-[#f3f4f6]">{value}</dd>
		</div>
	);
}

/** How current the health data is. There is nothing to set up in the web app. */
export function AppleHealthStatus() {
	const { status, loading, error } = useIntegration("appleHealth");
	if (!status) return <SettingsSection loading={loading} error={error} />;

	return (
		<SettingsSection>
			<dl className="flex flex-col gap-2">
				<Row
					label="Last upload"
					value={
						status.lastSyncAt
							? utcToLocaleString(status.lastSyncAt)
							: "No upload yet"
					}
				/>
				<Row
					label="Newest day"
					value={status.newestDate ? formatDay(status.newestDate) : "No data"}
				/>
			</dl>
			<p className="text-xs text-[#9ca1ab]">
				Comes from the iOS app, which reads Apple Health on your iPhone. Turn it
				on there under Integrations.
			</p>
		</SettingsSection>
	);
}
