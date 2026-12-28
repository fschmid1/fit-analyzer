import { useCallback, useEffect, useState } from "react";
import { useLocation } from "react-router-dom";
import { fetchUnreadCheckinCount } from "../lib/api";

const CHECKINS_CHANGED_EVENT = "checkins:changed";
const POLL_INTERVAL_MS = 60_000;

/** Tell mounted unread-count hooks that check-ins changed. */
export function notifyCheckinsChanged(): void {
	window.dispatchEvent(new Event(CHECKINS_CHANGED_EVENT));
}

/**
 * The unread check-in badge count: fetched on mount, on route change and on a
 * 60s interval while the tab is visible, with a manual refresh callback.
 */
export function useUnreadCheckins(): {
	unreadCount: number;
	refresh: () => void;
} {
	const location = useLocation();
	const [unreadCount, setUnreadCount] = useState(0);

	const refresh = useCallback(() => {
		fetchUnreadCheckinCount()
			.then(setUnreadCount)
			.catch(() => {
				/* badge is best-effort */
			});
	}, []);

	// biome-ignore lint/correctness/useExhaustiveDependencies: pathname is intentionally included to refetch on route change
	useEffect(() => {
		refresh();
	}, [refresh, location.pathname]);

	useEffect(() => {
		const onChanged = () => refresh();
		const onVisibility = () => {
			if (document.visibilityState === "visible") refresh();
		};
		window.addEventListener(CHECKINS_CHANGED_EVENT, onChanged);
		document.addEventListener("visibilitychange", onVisibility);
		const timer = window.setInterval(() => {
			if (document.visibilityState === "visible") refresh();
		}, POLL_INTERVAL_MS);
		return () => {
			window.removeEventListener(CHECKINS_CHANGED_EVENT, onChanged);
			document.removeEventListener("visibilitychange", onVisibility);
			window.clearInterval(timer);
		};
	}, [refresh]);

	return { unreadCount, refresh };
}
