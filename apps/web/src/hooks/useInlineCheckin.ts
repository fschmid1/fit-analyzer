import { useEffect, useRef, useState } from "react";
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
	const [checkin, setCheckin] = useState<CoachCheckin | null>(null);
	const queryRef = useRef(query);
	queryRef.current = query;
	const queryKey = query ? JSON.stringify(query) : null;

	useEffect(() => {
		void refreshKey;
		const activeQuery = queryRef.current;
		if (!activeQuery || !queryKey) {
			setCheckin(null);
			return;
		}
		let cancelled = false;
		const load = async () => {
			try {
				const data = await fetchCheckins({ ...activeQuery, limit: 1 });
				if (cancelled) return;
				setCheckin(data.checkins.find((c) => c.status !== "dismissed") ?? null);
			} catch {
				/* inline strip is best-effort */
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
	}, [queryKey, refreshKey, pollMs]);

	return checkin;
}
