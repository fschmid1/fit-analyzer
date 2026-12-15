/**
 * Freshness policy for automatic analysis: only a recent ride earns a report on
 * import.
 *
 * The coach's time belongs to what the athlete is actually riding. A history
 * backfill can pull in a decade of rides at once, and a report on a ride from
 * three winters ago is not worth a provider call nobody asked for. An older
 * ride is not lost: opening it requests the analysis directly, and that path
 * has no window.
 *
 * Pure on purpose — the window arithmetic is testable without the shared db.
 */

const DAY_MS = 24 * 60 * 60 * 1000;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

/** Days since 1970-01-01 for an ISO date, or null when the date is unusable. */
function dayNumber(isoDate: string): number | null {
	// Activity dates may carry a time suffix; only the calendar day matters.
	const date = isoDate.slice(0, 10);
	if (!ISO_DATE.test(date)) return null;
	const ms = Date.UTC(
		Number(date.slice(0, 4)),
		Number(date.slice(5, 7)) - 1,
		Number(date.slice(8, 10)),
	);
	// Date.UTC rolls an impossible day over (2026-02-30 becomes March 2), so
	// the round trip must agree before the number is trusted.
	if (new Date(ms).toISOString().slice(0, 10) !== date) return null;
	return Math.round(ms / DAY_MS);
}

/**
 * Whether a ride dated `rideDate` still deserves an analysis on import.
 *
 * The window is `windowDays` days ending today, today inclusive: a ride
 * exactly `windowDays` ago is due, one day older is not. A future-dated ride is
 * not stale — clock skew or a device timezone can leave an import marginally
 * ahead — so it stays due rather than silently losing its report.
 *
 * An unreadable date is not evidence of a fresh ride, so it is left alone; the
 * athlete can still ask for the analysis by opening it.
 */
export function isAnalysisDue(
	rideDate: string,
	todayIsoDate: string,
	windowDays = 7,
): boolean {
	const ride = dayNumber(rideDate);
	const today = dayNumber(todayIsoDate);
	if (ride === null || today === null) return false;
	return ride >= today - windowDays;
}
