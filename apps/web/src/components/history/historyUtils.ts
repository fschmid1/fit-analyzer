import type {
	ActivityListItem,
	ActivitySummary,
	CrossTrainingSession,
} from "@fit-analyzer/shared";

export type HistoryVariant = "timeline" | "cards" | "compact";
export type HistoryFilter = "all" | "rides" | "sessions";

export type HistoryEntry =
	| {
			kind: "ride";
			id: string;
			date: string;
			activity: ActivityListItem;
	  }
	| {
			kind: "session";
			id: string;
			date: string;
			session: CrossTrainingSession;
	  };

export interface HistoryMonthGroup {
	key: string;
	label: string;
	entries: HistoryEntry[];
	rideCount: number;
	sessionCount: number;
	totalDurationSeconds: number;
	totalDistanceKm: number;
}

export interface HistorySummary {
	rides: number;
	sessions: number;
	totalDurationSeconds: number;
	totalDistanceKm: number;
}

const SPORT_LABELS: Record<string, string> = {
	WeightTraining: "Strength",
	Crossfit: "CrossFit",
	Run: "Run",
	Swim: "Swim",
	Rowing: "Row",
	Yoga: "Yoga",
	Walk: "Walk",
	Hike: "Hike",
	Workout: "Workout",
};

const SPORT_COLORS: Record<string, string> = {
	WeightTraining: "#f59e0b",
	Crossfit: "#f59e0b",
	Run: "#22c55e",
	Walk: "#22c55e",
	Hike: "#22c55e",
	Swim: "#38bdf8",
	Rowing: "#38bdf8",
	Yoga: "#a3c6ff",
};

export const RIDE_COLOR = "#6aa6ff";

export function sportLabel(sport: string): string {
	return SPORT_LABELS[sport] ?? sport;
}

export function sportColor(sport: string): string {
	return SPORT_COLORS[sport] ?? RIDE_COLOR;
}

export function parseHistoryDate(dateStr: string): Date | null {
	const date = new Date(`${dateStr}T00:00:00`);
	return Number.isNaN(date.getTime()) ? null : date;
}

export function formatDuration(totalSeconds: number): string {
	const safeSeconds = Math.max(0, Math.round(totalSeconds));
	const hours = Math.floor(safeSeconds / 3600);
	const minutes = Math.floor((safeSeconds % 3600) / 60);
	if (hours > 0 && minutes > 0) {
		return `${hours}h ${minutes}m`;
	}
	if (hours > 0) {
		return `${hours}h`;
	}
	return `${minutes}m`;
}

export function formatDate(dateStr: string): string {
	const date = parseHistoryDate(dateStr);
	if (!date) return dateStr;
	return date.toLocaleDateString("en-US", {
		weekday: "short",
		month: "short",
		day: "numeric",
		year: "numeric",
	});
}

export function formatShortDate(dateStr: string): string {
	const date = parseHistoryDate(dateStr);
	if (!date) return dateStr;
	return date.toLocaleDateString("en-US", {
		month: "short",
		day: "numeric",
	});
}

export function formatDayNumber(dateStr: string): string {
	const date = parseHistoryDate(dateStr);
	return date ? String(date.getDate()) : "—";
}

export function formatWeekdayShort(dateStr: string): string {
	const date = parseHistoryDate(dateStr);
	if (!date) return "";
	return date.toLocaleDateString("en-US", { weekday: "short" });
}

export function formatMonthLabel(dateStr: string): string {
	const date = parseHistoryDate(dateStr);
	if (!date) return dateStr;
	return date.toLocaleDateString("en-US", {
		month: "long",
		year: "numeric",
	});
}

export function formatDistance(km: number | null | undefined): string {
	if (km == null) return "—";
	const value = Number.isInteger(km) ? String(km) : km.toFixed(1);
	return `${value} km`;
}

export function locationLabel(
	summary: Pick<
		ActivitySummary,
		"locationCity" | "locationState" | "locationCountry"
	>,
): string | null {
	const city = summary.locationCity?.trim();
	const state = summary.locationState?.trim();
	const country = summary.locationCountry?.trim();
	const region = state || country;
	const parts = [city, region].filter((part): part is string => Boolean(part));
	return parts.length > 0 ? parts.join(", ") : null;
}

export function sessionShowsName(session: CrossTrainingSession): boolean {
	const name = session.name.trim();
	const sport = sportLabel(session.sport);
	return (
		name !== "" &&
		name.toLowerCase() !== sport.toLowerCase() &&
		name.toLowerCase() !== session.sport.toLowerCase()
	);
}

export function sessionTitle(session: CrossTrainingSession): string {
	return sessionShowsName(session)
		? session.name.trim()
		: sportLabel(session.sport);
}

export function sessionSource(session: CrossTrainingSession): string {
	return session.source === "apple-health" ? "Apple Health" : "intervals.icu";
}

export function entryTitle(entry: HistoryEntry): string {
	return entry.kind === "ride" ? "Ride" : sessionTitle(entry.session);
}

export function entrySubtitle(entry: HistoryEntry): string {
	if (entry.kind === "ride") {
		return locationLabel(entry.activity.summary) ?? "Recorded ride";
	}
	const session = entry.session;
	const parts: string[] = [];
	if (sessionShowsName(session)) {
		parts.push(sportLabel(session.sport));
	}
	if (session.startTime) {
		parts.push(session.startTime);
	}
	if (parts.length === 0) {
		return "Cross-training";
	}
	return parts.join(" · ");
}

export function buildHistoryEntries(
	activities: ActivityListItem[],
	sessions: CrossTrainingSession[],
): HistoryEntry[] {
	const entries: HistoryEntry[] = [
		...activities.map<HistoryEntry>((activity) => ({
			kind: "ride",
			id: activity.id,
			date: activity.summary.date || activity.date,
			activity,
		})),
		...sessions.map<HistoryEntry>((session) => ({
			kind: "session",
			id: session.id,
			date: session.date,
			session,
		})),
	];

	return entries.sort((a, b) => {
		const dateCompare = b.date.localeCompare(a.date);
		if (dateCompare !== 0) return dateCompare;
		const aCreated =
			a.kind === "ride" ? a.activity.createdAt : a.session.createdAt;
		const bCreated =
			b.kind === "ride" ? b.activity.createdAt : b.session.createdAt;
		return bCreated.localeCompare(aCreated);
	});
}

function entrySearchText(entry: HistoryEntry): string {
	const dateText = `${formatDate(entry.date)} ${formatShortDate(entry.date)} ${formatMonthLabel(entry.date)}`;
	if (entry.kind === "ride") {
		const location = locationLabel(entry.activity.summary) ?? "";
		const sources = [
			entry.activity.stravaActivityId ? "strava" : "",
			entry.activity.wahooActivityId ? "wahoo" : "",
		].join(" ");
		return `ride cycling bike ${dateText} ${location} ${sources}`.toLowerCase();
	}
	const session = entry.session;
	return [
		sessionTitle(session),
		session.sport,
		sportLabel(session.sport),
		session.name,
		session.description ?? "",
		session.tags.join(" "),
		session.startTime ?? "",
		session.source,
		dateText,
	]
		.join(" ")
		.toLowerCase();
}

export function filterHistoryEntries(
	entries: HistoryEntry[],
	filter: HistoryFilter,
	query: string,
): HistoryEntry[] {
	const normalizedQuery = query.trim().toLowerCase();
	return entries.filter((entry) => {
		if (filter === "rides" && entry.kind !== "ride") return false;
		if (filter === "sessions" && entry.kind !== "session") return false;
		if (!normalizedQuery) return true;
		return entrySearchText(entry).includes(normalizedQuery);
	});
}

function entryDurationSeconds(entry: HistoryEntry): number {
	return entry.kind === "ride"
		? entry.activity.summary.totalTimerTime
		: entry.session.durationSeconds;
}

function entryDistanceKm(entry: HistoryEntry): number {
	return (
		(entry.kind === "ride"
			? entry.activity.summary.totalDistanceKm
			: entry.session.distanceKm) ?? 0
	);
}

export function groupEntriesByMonth(
	entries: HistoryEntry[],
): HistoryMonthGroup[] {
	const groups: HistoryMonthGroup[] = [];
	let current: HistoryMonthGroup | null = null;

	for (const entry of entries) {
		const key = entry.date.slice(0, 7);
		if (!current || current.key !== key) {
			current = {
				key,
				label: formatMonthLabel(entry.date),
				entries: [],
				rideCount: 0,
				sessionCount: 0,
				totalDurationSeconds: 0,
				totalDistanceKm: 0,
			};
			groups.push(current);
		}
		current.entries.push(entry);
		if (entry.kind === "ride") {
			current.rideCount += 1;
		} else {
			current.sessionCount += 1;
		}
		current.totalDurationSeconds += entryDurationSeconds(entry);
		current.totalDistanceKm += entryDistanceKm(entry);
	}

	return groups;
}

export function summarizeHistory(entries: HistoryEntry[]): HistorySummary {
	return entries.reduce<HistorySummary>(
		(summary, entry) => {
			if (entry.kind === "ride") {
				summary.rides += 1;
			} else {
				summary.sessions += 1;
			}
			summary.totalDurationSeconds += entryDurationSeconds(entry);
			summary.totalDistanceKm += entryDistanceKm(entry);
			return summary;
		},
		{ rides: 0, sessions: 0, totalDurationSeconds: 0, totalDistanceKm: 0 },
	);
}

export function groupCountLabel(group: HistoryMonthGroup): string {
	const parts: string[] = [];
	if (group.rideCount > 0) {
		parts.push(
			`${group.rideCount} ${group.rideCount === 1 ? "ride" : "rides"}`,
		);
	}
	if (group.sessionCount > 0) {
		parts.push(
			`${group.sessionCount} cross-training ${
				group.sessionCount === 1 ? "session" : "sessions"
			}`,
		);
	}
	return parts.join(" · ");
}
