import { useEffect, useState } from "react";
import type { CoachCheckin } from "@fit-analyzer/shared";
import { type CheckinQuery, fetchCheckins } from "../lib/api";

/**
 * Fetch one inline check-in for a subject filter and keep it fresh while the
 * page is open (the check-in may be created asynchronously after the page
 * mounts, e.g. a ride debrief after analysis + hidden filing settles).
 */
export function useInlineCheckin(
	query: CheckinQuery | null,
	options: { refreshKey?: string | number | null; pollMs?: number } = {},
): CoachCheckin | null {
	const { refreshKey = null, pollMs = 15_000 } = options;
	const queryKey = query ? JSON.stringify(query) : "";
	const [state, setState] = useState<{
		queryKey: string;
		checkin: CoachCheckin | null;
	}>({ queryKey: "", checkin: null });

	// refreshKey is part of the key so a status change re-fetches.
	const loadKey = `${queryKey}\u0000${refreshKey ?? ""}`;

	useEffect(() => {
		const activeKey = loadKey.slice(0, loadKey.indexOf("\u0000"));
		if (!activeKey) {
			setState({ queryKey: "", checkin: null });
			return;
		}
		const activeQuery = JSON.parse(activeKey) as CheckinQuery;
		let cancelled = false;
		const load = async () => {
			try {
				const data = await fetchCheckins({ ...activeQuery, limit: 1 });
				if (cancelled) return;
				setState({
					queryKey: activeKey,
					checkin: data.checkins.find((c) => c.status !== "dismissed") ?? null,
				});
			} catch {
				if (!cancelled) setState({ queryKey: activeKey, checkin: null });
			}
		};
		void load();
		const onVisibility = () => {
			if (document.visibilityState === "visible") void load();
		};
		document.addEventListener("visibilitychange", onVisibility);
		const timer = window.setInterval(() => {
			if (document.visibilityState === "visible") void load();
		}, pollMs);
		return () => {
			cancelled = true;
			document.removeEventListener("visibilitychange", onVisibility);
			window.clearInterval(timer);
		};
	}, [loadKey, pollMs]);

	return state.queryKey === queryKey ? state.checkin : null;
}
