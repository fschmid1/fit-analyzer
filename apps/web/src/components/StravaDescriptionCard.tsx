import { useCallback, useEffect, useMemo, useState } from "react";
import {
	AlertCircle,
	Check,
	ChevronDown,
	ChevronUp,
	Loader2,
	Lock,
	Pencil,
	Send,
	Trash2,
} from "lucide-react";
import type {
	StravaDescriptionActionResult,
	StravaDescriptionMode,
	StravaDescriptionPreview,
	StravaDescriptionPublishResponse,
} from "@fit-analyzer/shared";
import {
	connectStrava,
	fetchStravaDescriptionPreview,
	publishStravaDescription,
	removeStravaDescription,
} from "../lib/api";

interface StravaDescriptionCardProps {
	activityId: string;
}

const MODE_LABEL: Record<StravaDescriptionMode, string> = {
	off: "Off",
	compact: "Workout label",
	detailed: "Label + metrics",
};

/** Server outcomes → what the athlete reads. */
function describeOutcome(result: StravaDescriptionPublishResponse): {
	tone: "success" | "error" | "info";
	message: string;
	needsForce?: boolean;
} {
	const status: StravaDescriptionActionResult = result.status;
	switch (status) {
		case "published":
			return { tone: "success", message: "Strava description updated." };
		case "removed":
			return { tone: "success", message: "Block removed from Strava." };
		case "unchanged":
			return { tone: "info", message: "Strava already has this description." };
		case "athlete_edited":
			return {
				tone: "info",
				message:
					"You changed this block on Strava. Replace it with the generated version?",
				needsForce: true,
			};
		case "scope_missing":
			return {
				tone: "error",
				message: "Strava has not granted write access. Reconnect to continue.",
			};
		case "not_connected":
			return { tone: "error", message: "Strava is not connected." };
		case "not_linked":
			return { tone: "error", message: "This ride has no Strava activity." };
		case "not_found":
			return { tone: "error", message: "Strava no longer has this activity." };
		case "too_long":
			return {
				tone: "error",
				message: "The description would be too long for Strava.",
			};
		case "block_incomplete":
			return {
				tone: "error",
				message: "The managed block is malformed. Fix it on Strava first.",
			};
		case "error":
			return {
				tone: "error",
				message: result.error ?? "Strava rejected the update. Try again.",
			};
	}
}

/**
 * The activity-page card for the managed Strava description.
 *
 * It shows the exact block fit-analyzer would write, lets the athlete edit it
 * (or publish the generated text unchanged), and removes only our block. The
 * card never writes on its own: automatic publishing is a separate opt-in in
 * settings.
 */
export function StravaDescriptionCard({
	activityId,
}: StravaDescriptionCardProps) {
	const [preview, setPreview] = useState<StravaDescriptionPreview | null>(null);
	const [loading, setLoading] = useState(true);
	const [busy, setBusy] = useState(false);
	const [expanded, setExpanded] = useState(true);
	const [editing, setEditing] = useState(false);
	const [draft, setDraft] = useState("");
	const [banner, setBanner] = useState<{
		tone: "success" | "error" | "info";
		message: string;
		needsForce?: boolean;
	} | null>(null);

	const load = useCallback(async () => {
		setLoading(true);
		try {
			const data = await fetchStravaDescriptionPreview(activityId);
			setPreview(data);
			setDraft(data.renderedText ?? "");
		} catch {
			setPreview(null);
		} finally {
			setLoading(false);
		}
	}, [activityId]);

	useEffect(() => {
		void load();
	}, [load]);

	const canWrite = preview?.canWrite ?? false;
	const linked = preview?.linked ?? false;

	const statusLine = useMemo(() => {
		if (!preview) return "";
		if (!linked) return "Not linked to Strava";
		if (preview.athleteEdited) return "Edited on Strava";
		if (preview.publishedAt) return "Published";
		return "Not published";
	}, [preview, linked]);

	const runAction = async (
		action: (options: {
			text?: string;
			force?: boolean;
		}) => Promise<StravaDescriptionPublishResponse>,
		options: { text?: string; force?: boolean },
	) => {
		setBusy(true);
		setBanner(null);
		try {
			const result = await action(options);
			setBanner(describeOutcome(result));
			if (result.status === "published" || result.status === "removed") {
				setEditing(false);
			}
			await load();
		} catch (err) {
			setBanner({
				tone: "error",
				message: err instanceof Error ? err.message : "Request failed",
			});
		} finally {
			setBusy(false);
		}
	};

	const handlePublish = (force = false) => {
		const text = editing ? draft.trim() : undefined;
		void runAction((options) => publishStravaDescription(activityId, options), {
			text: text || undefined,
			force,
		});
	};

	const handleRemove = (force = false) => {
		void runAction((options) => removeStravaDescription(activityId, options), {
			force,
		});
	};

	// A ride that did not come from Strava has nothing to manage here: say so
	// rather than disappearing, so the athlete knows why the card is missing.
	if (!loading && !linked && !preview?.renderedText) {
		return (
			<div className="mx-6 mb-6 px-4 py-3 rounded-2xl bg-[#0c0d10] border border-[rgba(255,255,255,0.08)]">
				<p className="text-xs text-[#6b7280]">
					No managed description block. This ride was not imported from Strava,
					so there is no Strava description to update.
				</p>
			</div>
		);
	}

	return (
		<div className="mx-6 mb-6">
			<div className="bg-[#0c0d10] border border-[rgba(255,255,255,0.10)] rounded-2xl overflow-hidden">
				<button
					type="button"
					onClick={() => setExpanded((value) => !value)}
					className="flex items-center justify-between px-4 py-3 w-full bg-[#1c1e23]/50 border-b border-[rgba(255,255,255,0.08)] cursor-pointer"
				>
					<div className="flex items-center gap-2">
						<p className="text-xs font-medium text-[#9ca1ab] uppercase tracking-wider">
							Managed description block
						</p>
						{!loading && statusLine && (
							<span
								className={`px-1.5 py-0.5 text-[10px] rounded ${
									preview?.athleteEdited
										? "bg-amber-500/15 text-amber-300"
										: preview?.publishedAt
											? "bg-emerald-500/15 text-emerald-300"
											: "bg-white/5 text-[#9ca1ab]"
								}`}
							>
								{statusLine}
							</span>
						)}
					</div>
					{expanded ? (
						<ChevronUp className="w-4 h-4 text-[#9ca1ab]" />
					) : (
						<ChevronDown className="w-4 h-4 text-[#9ca1ab]" />
					)}
				</button>

				{expanded && (
					<div className="p-4 flex flex-col gap-3">
						{loading ? (
							<div className="flex items-center gap-2 text-sm text-[#9ca1ab]">
								<Loader2 className="w-4 h-4 animate-spin" />
								Loading…
							</div>
						) : (
							<>
								{!canWrite && (
									<div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 px-3 py-2 rounded-lg bg-amber-500/10 border border-amber-500/20">
										<div className="flex items-start gap-2">
											<Lock className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
											<p className="text-xs text-amber-200/90">
												{preview?.connected
													? "Strava has not granted write access. Reconnect to publish descriptions."
													: "Connect Strava before publishing a description."}
											</p>
										</div>
										<button
											type="button"
											onClick={() => connectStrava({ reauthorize: true })}
											className="px-3 py-1.5 text-xs font-medium text-amber-200 bg-amber-500/10 hover:bg-amber-500/20 border border-amber-500/30 rounded-lg transition-colors cursor-pointer shrink-0"
										>
											Reconnect
										</button>
									</div>
								)}

								{banner && (
									<div
										className={`flex flex-col sm:flex-row sm:items-center justify-between gap-2 px-3 py-2 rounded-lg border ${
											banner.tone === "success"
												? "bg-emerald-500/10 border-emerald-500/20 text-emerald-200"
												: banner.tone === "error"
													? "bg-red-500/10 border-red-500/20 text-red-200"
													: "bg-[#6aa6ff]/10 border-[#6aa6ff]/20 text-[#b6d2ff]"
										}`}
									>
										<div className="flex items-start gap-2">
											{banner.tone === "success" ? (
												<Check className="w-4 h-4 shrink-0 mt-0.5" />
											) : (
												<AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
											)}
											<p className="text-xs">{banner.message}</p>
										</div>
										{banner.needsForce && (
											<button
												type="button"
												onClick={() => handlePublish(true)}
												disabled={busy}
												className="px-3 py-1.5 text-xs font-medium rounded-lg bg-[#6aa6ff]/15 hover:bg-[#6aa6ff]/25 border border-[#6aa6ff]/30 transition-colors cursor-pointer disabled:opacity-50 shrink-0"
											>
												Replace anyway
											</button>
										)}
									</div>
								)}

								{editing ? (
									<textarea
										value={draft}
										onChange={(e) => setDraft(e.target.value)}
										rows={5}
										spellCheck={false}
										className="w-full px-3 py-2 text-xs font-mono bg-[#101114] border border-[rgba(255,255,255,0.12)] text-[#f3f4f6] rounded-lg focus:outline-none focus:border-[rgba(255,255,255,0.25)] resize-y"
									/>
								) : (
									<pre className="px-3 py-2 text-xs font-mono whitespace-pre-wrap break-words bg-[#101114] border border-[rgba(255,255,255,0.08)] text-[#c8ccd4] rounded-lg">
										{preview?.renderedText ?? "(nothing to render yet)"}
									</pre>
								)}

								<div className="flex flex-wrap items-center gap-2">
									<button
										type="button"
										onClick={() => handlePublish(false)}
										disabled={busy || !canWrite || !preview?.renderedText}
										className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#b6d2ff] bg-[#6aa6ff]/10 hover:bg-[#6aa6ff]/20 border border-[#6aa6ff]/20 hover:border-[#6aa6ff]/40 rounded-lg transition-[color,background-color,border-color] cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
									>
										{busy ? (
											<Loader2 className="w-3.5 h-3.5 animate-spin" />
										) : (
											<Send className="w-3.5 h-3.5" />
										)}
										{preview?.publishedAt
											? "Update on Strava"
											: "Publish to Strava"}
									</button>

									<button
										type="button"
										onClick={() => {
											setEditing((value) => !value);
											setBanner(null);
										}}
										disabled={busy}
										className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#9ca1ab] hover:text-[#f3f4f6] bg-white/5 hover:bg-white/10 border border-[rgba(255,255,255,0.10)] rounded-lg transition-colors cursor-pointer disabled:opacity-50"
									>
										<Pencil className="w-3.5 h-3.5" />
										{editing ? "Cancel edit" : "Edit before publishing"}
									</button>

									{preview?.publishedAt && (
										<button
											type="button"
											onClick={() => handleRemove(false)}
											disabled={busy || !canWrite}
											className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#9ca1ab] hover:text-red-300 bg-transparent hover:bg-red-500/10 border border-transparent hover:border-red-500/20 rounded-lg transition-colors cursor-pointer disabled:opacity-50"
										>
											<Trash2 className="w-3.5 h-3.5" />
											Remove block
										</button>
									)}

									<span className="text-[11px] text-[#6b7280] ml-auto">
										Mode: {MODE_LABEL[preview?.mode ?? "off"]} · your own text
										is kept
									</span>
								</div>
							</>
						)}
					</div>
				)}
			</div>
		</div>
	);
}
