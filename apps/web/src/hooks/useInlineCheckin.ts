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
	const [state, setState] = useState<{
		queryKey: string;
		checkin: CoachCheckin | null;
	}>({ queryKey: "", checkin: null });
	const queryKey = query ? JSON.stringify(query) : "";
	const loadKey = `${queryKey}\u0000${refreshKey ?? ""}`;

	useEffect(() => {
		const encodedQuery = loadKey.split("\u0000")[0];
		if (!encodedQuery) {
			setState({ queryKey: "", checkin: null });
			return;
		}
		const activeQuery = JSON.parse(encodedQuery) as CheckinQuery;
		let cancelled = false;
		const load = async () => {
			try {
				const data = await fetchCheckins({ ...activeQuery, limit: 1 });
				if (cancelled) return;
				setState({
					queryKey: encodedQuery,
					checkin: data.checkins.find((c) => c.status !== "dismissed") ?? null,
				});
			} catch {
				if (!cancelled) setState({ queryKey: encodedQuery, checkin: null });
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
