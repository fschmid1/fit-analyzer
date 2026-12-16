import { useState } from "react";
import { AlertCircle, Check, Loader2, RefreshCw, Send } from "lucide-react";
import type { StravaDescriptionListState } from "@fit-analyzer/shared";
import { connectStrava, publishStravaDescription } from "../lib/api";
import {
	type StravaDescriptionOutcome,
	describeStravaDescriptionOutcome,
} from "../lib/stravaDescriptionOutcome";

interface StravaDescriptionButtonProps {
	activityId: string;
	/** Compact state from the activity list; null when nothing was published. */
	initial?: StravaDescriptionListState | null;
}

/**
 * One-click publish of the managed description block from the activity list.
 *
 * The activity page card shows the block and lets the athlete edit it; this is
 * the shortcut for a past ride. It publishes the current render, so a ride is
 * one click away from a description even if it was imported before the feature
 * existed. It never writes on its own.
 */
export function StravaDescriptionButton({
	activityId,
	initial,
}: StravaDescriptionButtonProps) {
	const [busy, setBusy] = useState(false);
	const [published, setPublished] = useState(initial?.status === "published");
	const [outcome, setOutcome] = useState<StravaDescriptionOutcome | null>(null);

	const publish = async (force = false) => {
		setBusy(true);
		setOutcome(null);
		try {
			const result = await publishStravaDescription(activityId, { force });
			if (result.status === "published" || result.status === "unchanged") {
				setPublished(true);
			}
			const next = describeStravaDescriptionOutcome(result);
			// "Already up to date" is not worth a line in a list row.
			const quiet = next.tone === "info" && !next.needsForce;
			setOutcome(quiet ? null : next);
		} catch (error) {
			setOutcome({
				tone: "error",
				message: error instanceof Error ? error.message : "Publish failed",
			});
		} finally {
			setBusy(false);
		}
	};

	return (
		<div className="flex max-w-[220px] shrink-0 flex-col items-end gap-1">
			<button
				type="button"
				onClick={() => void publish(false)}
				disabled={busy}
				title={
					published
						? "Update the Strava description"
						: "Add the Strava description"
				}
				aria-label={
					published
						? "Update the Strava description"
						: "Add the Strava description"
				}
				className="flex items-center gap-1.5 rounded-lg border border-[#fc4c02]/25 bg-[#fc4c02]/10 px-2.5 py-1.5 text-xs font-medium text-[#ffb08a] transition-colors duration-200 hover:bg-[#fc4c02]/20 disabled:cursor-not-allowed disabled:opacity-50 sm:px-3"
			>
				{busy ? (
					<Loader2 className="h-3.5 w-3.5 animate-spin" />
				) : published ? (
					<RefreshCw className="h-3.5 w-3.5" />
				) : (
					<Send className="h-3.5 w-3.5" />
				)}
				<span className="sm:hidden">{published ? "Update" : "Describe"}</span>
				<span className="hidden sm:inline">
					{published ? "Update description" : "Add description"}
				</span>
			</button>

			{outcome && (
				<div
					className={`flex flex-col items-end gap-1 text-right text-[11px] leading-tight ${
						outcome.tone === "success"
							? "text-emerald-300"
							: outcome.tone === "error"
								? "text-red-300"
								: "text-[#b6d2ff]"
					}`}
				>
					<p className="flex items-start justify-end gap-1">
						{outcome.tone === "success" ? (
							<Check className="mt-px h-3 w-3 shrink-0" />
						) : (
							<AlertCircle className="mt-px h-3 w-3 shrink-0" />
						)}
						<span>{outcome.message}</span>
					</p>
					{outcome.needsReconnect && (
						<button
							type="button"
							onClick={() => connectStrava({ reauthorize: true })}
							className="rounded-md border border-amber-500/30 bg-amber-500/10 px-2 py-0.5 text-[11px] font-medium text-amber-200 transition-colors hover:bg-amber-500/20"
						>
							Reconnect
						</button>
					)}
					{outcome.needsForce && (
						<button
							type="button"
							onClick={() => void publish(true)}
							disabled={busy}
							className="rounded-md border border-[#6aa6ff]/30 bg-[#6aa6ff]/15 px-2 py-0.5 text-[11px] font-medium text-[#b6d2ff] transition-colors hover:bg-[#6aa6ff]/25 disabled:opacity-50"
						>
							Replace anyway
						</button>
					)}
				</div>
			)}
		</div>
	);
}
