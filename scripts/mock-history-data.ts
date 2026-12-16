import type { Database } from "bun:sqlite";

/** Matches the Authentik header Vite injects in local dev. */
export const MOCK_USER_ID = "accounts@festech.de";

interface MockRide {
	id: string;
	date: string;
	durationSeconds: number;
	distanceKm: number | null;
	avgPower: number | null;
	normalizedPower: number | null;
	maxPower: number | null;
	avgHeartRate: number | null;
	maxHeartRate: number | null;
	avgCadence: number | null;
	totalWork: number | null;
	city?: string | null;
	state?: string | null;
	country?: string | null;
	stravaId?: string | null;
	wahooId?: string | null;
}

interface MockSession {
	id: string;
	date: string;
	startTime: string | null;
	sport: string;
	name: string;
	durationSeconds: number;
	elapsedSeconds: number | null;
	distanceKm: number | null;
	avgHeartRate: number | null;
	maxHeartRate: number | null;
	trainingLoad: number | null;
	kgLifted: number | null;
	description: string | null;
	tags: string[];
}

const rides: MockRide[] = [
	{
		id: "mock-ride-01",
		date: "2026-12-14",
		durationSeconds: 4320,
		distanceKm: 34.8,
		avgPower: 214,
		normalizedPower: 236,
		maxPower: 612,
		avgHeartRate: 148,
		maxHeartRate: 176,
		avgCadence: 88,
		totalWork: 924,
		city: "Berlin",
		state: "BE",
		country: "DE",
		stravaId: "mock-strava-01",
	},
	{
		id: "mock-ride-02",
		date: "2026-12-11",
		durationSeconds: 7500,
		distanceKm: 58.4,
		avgPower: 198,
		normalizedPower: 221,
		maxPower: 540,
		avgHeartRate: 141,
		maxHeartRate: 171,
		avgCadence: 86,
		totalWork: 1485,
		city: "Potsdam",
		state: "BB",
		country: "DE",
		wahooId: "mock-wahoo-01",
	},
	{
		id: "mock-ride-03",
		date: "2026-12-07",
		durationSeconds: 2700,
		distanceKm: null,
		avgPower: 232,
		normalizedPower: 248,
		maxPower: 700,
		avgHeartRate: 155,
		maxHeartRate: 182,
		avgCadence: 92,
		totalWork: 626,
	},
	{
		id: "mock-ride-04",
		date: "2026-12-03",
		durationSeconds: 5700,
		distanceKm: 46.2,
		avgPower: 187,
		normalizedPower: 205,
		maxPower: 498,
		avgHeartRate: 134,
		maxHeartRate: 166,
		avgCadence: 85,
		totalWork: 1066,
		city: "Leipzig",
		state: "SN",
		country: "DE",
		stravaId: "mock-strava-04",
	},
	{
		id: "mock-ride-05",
		date: "2026-11-29",
		durationSeconds: 11400,
		distanceKm: 89.7,
		avgPower: 176,
		normalizedPower: 193,
		maxPower: 460,
		avgHeartRate: 139,
		maxHeartRate: 168,
		avgCadence: 84,
		totalWork: 2006,
		city: "Dresden",
		state: "SN",
		country: "DE",
		stravaId: "mock-strava-05",
	},
	{
		id: "mock-ride-06",
		date: "2026-11-21",
		durationSeconds: 5280,
		distanceKm: 41.3,
		avgPower: 205,
		normalizedPower: 224,
		maxPower: 580,
		avgHeartRate: 146,
		maxHeartRate: 174,
		avgCadence: 87,
		totalWork: 1082,
		city: "Berlin",
		state: "BE",
		country: "DE",
		wahooId: "mock-wahoo-06",
	},
	{
		id: "mock-ride-07",
		date: "2026-11-08",
		durationSeconds: 3120,
		distanceKm: 24.6,
		avgPower: null,
		normalizedPower: null,
		maxPower: null,
		avgHeartRate: 128,
		maxHeartRate: 157,
		avgCadence: null,
		totalWork: null,
		city: "Hamburg",
		state: "HH",
		country: "DE",
		stravaId: "mock-strava-07",
	},
	{
		id: "mock-ride-08",
		date: "2026-10-25",
		durationSeconds: 8400,
		distanceKm: 66.1,
		avgPower: 192,
		normalizedPower: 210,
		maxPower: 520,
		avgHeartRate: 143,
		maxHeartRate: 172,
		avgCadence: 86,
		totalWork: 1613,
		city: "Munich",
		state: "BY",
		country: "DE",
		stravaId: "mock-strava-08",
	},
	{
		id: "mock-ride-09",
		date: "2026-10-12",
		durationSeconds: 3900,
		distanceKm: 31.5,
		avgPower: 221,
		normalizedPower: 242,
		maxPower: 650,
		avgHeartRate: 152,
		maxHeartRate: 180,
		avgCadence: 89,
		totalWork: 862,
		city: "Berlin",
		state: "BE",
		country: "DE",
	},
	{
		id: "mock-ride-10",
		date: "2026-09-27",
		durationSeconds: 14700,
		distanceKm: 112.4,
		avgPower: 168,
		normalizedPower: 186,
		maxPower: 440,
		avgHeartRate: 137,
		maxHeartRate: 169,
		avgCadence: 83,
		totalWork: 2470,
		city: "Brandenburg",
		state: "BB",
		country: "DE",
		stravaId: "mock-strava-10",
	},
	{
		id: "mock-ride-11",
		date: "2026-09-13",
		durationSeconds: 6000,
		distanceKm: 47.8,
		avgPower: 201,
		normalizedPower: 218,
		maxPower: 505,
		avgHeartRate: 144,
		maxHeartRate: 173,
		avgCadence: 88,
		totalWork: 1206,
		city: "Berlin",
		state: "BE",
		country: "DE",
		wahooId: "mock-wahoo-11",
	},
];

const sessions: MockSession[] = [
	{
		id: "mock-session-01",
		date: "2026-12-15",
		startTime: "18:30",
		sport: "WeightTraining",
		name: "Leg day",
		durationSeconds: 3000,
		elapsedSeconds: 3600,
		distanceKm: null,
		avgHeartRate: 122,
		maxHeartRate: 154,
		trainingLoad: 82,
		kgLifted: 5400,
		description:
			"Back squats 5x5, Romanian deadlifts 4x8, calf raises to finish.",
		tags: ["legs", "strength"],
	},
	{
		id: "mock-session-02",
		date: "2026-12-12",
		startTime: "07:15",
		sport: "Run",
		name: "Tempo run",
		durationSeconds: 2280,
		elapsedSeconds: 2400,
		distanceKm: 7.4,
		avgHeartRate: 156,
		maxHeartRate: 176,
		trainingLoad: 74,
		kgLifted: null,
		description: "Warm-up 10 min, 20 min tempo, easy cool-down.",
		tags: ["run", "tempo"],
	},
	{
		id: "mock-session-03",
		date: "2026-12-09",
		startTime: "06:45",
		sport: "Swim",
		name: "Swim",
		durationSeconds: 2400,
		elapsedSeconds: 2700,
		distanceKm: 1.6,
		avgHeartRate: 132,
		maxHeartRate: 150,
		trainingLoad: 48,
		kgLifted: null,
		description: null,
		tags: ["swim", "endurance"],
	},
	{
		id: "mock-session-04",
		date: "2026-12-05",
		startTime: "17:00",
		sport: "WeightTraining",
		name: "Upper body",
		durationSeconds: 2700,
		elapsedSeconds: 3000,
		distanceKm: null,
		avgHeartRate: 115,
		maxHeartRate: 148,
		trainingLoad: 61,
		kgLifted: 4200,
		description: "Bench press, rows, overhead press, pull-ups.",
		tags: ["push", "strength"],
	},
	{
		id: "mock-session-05",
		date: "2026-11-30",
		startTime: "20:00",
		sport: "Yoga",
		name: "Yoga",
		durationSeconds: 2100,
		elapsedSeconds: 2100,
		distanceKm: null,
		avgHeartRate: 88,
		maxHeartRate: 102,
		trainingLoad: 18,
		kgLifted: null,
		description: "Recovery flow for hips and hamstrings.",
		tags: ["mobility", "recovery"],
	},
	{
		id: "mock-session-06",
		date: "2026-11-18",
		startTime: "18:00",
		sport: "Rowing",
		name: "Rowing intervals",
		durationSeconds: 1800,
		elapsedSeconds: 2400,
		distanceKm: 6.2,
		avgHeartRate: 149,
		maxHeartRate: 170,
		trainingLoad: 68,
		kgLifted: null,
		description: "6 x 500 m with 90 s easy rest.",
		tags: ["row", "intervals"],
	},
	{
		id: "mock-session-07",
		date: "2026-11-05",
		startTime: "18:15",
		sport: "WeightTraining",
		name: "Strength",
		durationSeconds: 3300,
		elapsedSeconds: 3900,
		distanceKm: null,
		avgHeartRate: 118,
		maxHeartRate: 152,
		trainingLoad: 88,
		kgLifted: 6100,
		description: null,
		tags: ["strength"],
	},
	{
		id: "mock-session-08",
		date: "2026-10-18",
		startTime: "09:30",
		sport: "Hike",
		name: "Lake hike",
		durationSeconds: 8100,
		elapsedSeconds: 9300,
		distanceKm: 9.3,
		avgHeartRate: 112,
		maxHeartRate: 141,
		trainingLoad: 55,
		kgLifted: null,
		description: "Autumn hike around the lake with a coffee stop.",
		tags: ["outdoors", "recovery"],
	},
	{
		id: "mock-session-09",
		date: "2026-09-20",
		startTime: "17:30",
		sport: "Crossfit",
		name: "CrossFit",
		durationSeconds: 2700,
		elapsedSeconds: 3600,
		distanceKm: null,
		avgHeartRate: 142,
		maxHeartRate: 175,
		trainingLoad: 79,
		kgLifted: 2800,
		description: "AMRAP: rowing, wall balls, kettlebell swings.",
		tags: ["crossfit", "conditioning"],
	},
	{
		id: "mock-session-10",
		date: "2026-09-06",
		startTime: "16:00",
		sport: "Walk",
		name: "Walk",
		durationSeconds: 1800,
		elapsedSeconds: 1800,
		distanceKm: 2.6,
		avgHeartRate: 96,
		maxHeartRate: 110,
		trainingLoad: 15,
		kgLifted: null,
		description: null,
		tags: [],
	},
];

function makeRecords(ride: MockRide) {
	const pointCount = Math.min(
		90,
		Math.max(20, Math.round(ride.durationSeconds / 60)),
	);
	const stepSeconds = ride.durationSeconds / pointCount;
	const start = new Date(`${ride.date}T08:00:00Z`).getTime();
	const basePower = ride.avgPower ?? 0;
	return Array.from({ length: pointCount }, (_, index) => {
		const wave = Math.sin(index / 4) * 0.18 + Math.sin(index / 9) * 0.08;
		const power = basePower > 0 ? Math.round(basePower * (1 + wave)) : null;
		const heartRate =
			ride.avgHeartRate != null
				? Math.round(ride.avgHeartRate + Math.sin(index / 6) * 7)
				: null;
		return {
			timestamp: new Date(start + index * stepSeconds * 1000).toISOString(),
			elapsedSeconds: Math.round(index * stepSeconds),
			power,
			heartRate,
			cadence: ride.avgCadence,
			speed:
				ride.distanceKm != null
					? Math.round(((ride.distanceKm * 1000) / ride.durationSeconds) * 10) /
						10
					: null,
			gradient: 0,
			lat: null,
			lng: null,
		};
	});
}

export interface MockHistorySeedCounts {
	rides: number;
	sessions: number;
}

/**
 * Replace the mock rows for one user. Only rows whose ids start with `mock-`
 * are removed, so pointing this at a shared database never wipes real data.
 */
export function seedMockHistory(
	db: Database,
	userId = MOCK_USER_ID,
): MockHistorySeedCounts {
	const deleteRides = db.prepare(
		"DELETE FROM activities WHERE user_id = ? AND id LIKE 'mock-ride-%'",
	);
	const deleteSessions = db.prepare(
		"DELETE FROM cross_training_sessions WHERE user_id = ? AND id LIKE 'mock-session-%'",
	);
	const insertRide = db.prepare(
		`INSERT INTO activities
			(id, date, summary, records, laps, intervals, interval_minutes, custom_ranges,
			 user_id, created_at, analysis, analysis_tool_calls, analysis_status,
			 analysis_error, strava_activity_id, wahoo_activity_id, intervals_icu_activity_id)
		 VALUES (?, ?, ?, ?, ?, '[]', '', '[]', ?, ?, NULL, NULL, 'idle', NULL, ?, ?, NULL)`,
	);
	const insertSession = db.prepare(
		`INSERT INTO cross_training_sessions
			(id, user_id, date, start_time, sport, name, duration_seconds,
			 elapsed_seconds, distance_meters, avg_heart_rate, max_heart_rate,
			 training_load, kg_lifted, description, tags, source, source_activity_id, created_at)
		 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'intervals-icu', ?, ?)`,
	);

	const seed = db.transaction(() => {
		deleteRides.run(userId);
		deleteSessions.run(userId);

		for (const ride of rides) {
			const records = makeRecords(ride);
			const summary = {
				date: ride.date,
				totalTimerTime: ride.durationSeconds,
				totalDistanceKm: ride.distanceKm,
				avgPower: ride.avgPower,
				normalizedPower: ride.normalizedPower,
				maxPower: ride.maxPower,
				avgHeartRate: ride.avgHeartRate,
				maxHeartRate: ride.maxHeartRate,
				avgCadence: ride.avgCadence,
				normalizedCadence: ride.avgCadence,
				totalWork: ride.totalWork,
				peak1minPower: null,
				peak5minPower: null,
				peak20minPower: null,
				locationCity: ride.city ?? null,
				locationState: ride.state ?? null,
				locationCountry: ride.country ?? null,
			};
			const laps = [
				{
					startSeconds: 0,
					endSeconds: ride.durationSeconds,
					avgPower: ride.avgPower,
					avgHeartRate: ride.avgHeartRate,
					avgCadence: ride.avgCadence,
				},
			];
			insertRide.run(
				ride.id,
				ride.date,
				JSON.stringify(summary),
				JSON.stringify(records),
				JSON.stringify(laps),
				userId,
				`${ride.date}T10:00:00.000Z`,
				ride.stravaId ?? null,
				ride.wahooId ?? null,
			);
		}

		for (const session of sessions) {
			insertSession.run(
				session.id,
				userId,
				session.date,
				session.startTime,
				session.sport,
				session.name,
				session.durationSeconds,
				session.elapsedSeconds,
				session.distanceKm != null ? session.distanceKm * 1000 : null,
				session.avgHeartRate,
				session.maxHeartRate,
				session.trainingLoad,
				session.kgLifted,
				session.description,
				JSON.stringify(session.tags),
				`mock-session-source-${session.id}`,
				`${session.date}T20:00:00.000Z`,
			);
		}
	});

	seed();
	return { rides: rides.length, sessions: sessions.length };
}
