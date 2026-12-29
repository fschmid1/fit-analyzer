import { expect, it } from "bun:test";
import {
	type ActivityRecord,
	type ActivitySummary,
	type LapMarker,
	detectPowerIntervals,
} from "@fit-analyzer/shared";
import { formatCopyBoxText, formatElapsedTime } from "./formatters";
import { gradientSegments } from "./geo";
import { routePoints } from "./routePoints";
import {
	buildRideIntervals,
	computeAverages,
	parseIntervalSeconds,
} from "./stats";

/**
 * Exports what the ride maths returns for a few made-up rides. The iOS app has
 * its own port (apps/ios/Packages/FitCore/Sources/FitCore/Rides), and its tests
 * compare with this file, so a change here must be made there as well.
 */

const FIXTURE = `${import.meta.dir}/../../../ios/Packages/FitCore/Tests/FitCoreTests/Fixtures/rides.json`;
const UPDATE_COMMAND =
	"UPDATE_IOS_FIXTURES=1 bun test --isolate apps/web/src/lib/iosRideMath.test.ts";

/** The same pseudo-random numbers on every run. */
function createNoise(seed: number) {
	let state = seed;
	return (spread: number) => {
		state = (state * 1103515245 + 12345) % 2147483648;
		return Math.round((state / 2147483648 - 0.5) * 2 * spread);
	};
}

type Sample = Partial<Omit<ActivityRecord, "timestamp">> & {
	elapsedSeconds: number;
};

const record = (sample: Sample): ActivityRecord => ({
	timestamp: new Date(0),
	power: null,
	heartRate: null,
	cadence: null,
	speed: null,
	gradient: null,
	lat: null,
	lng: null,
	...sample,
});

/** Efforts with recoveries, coasting, dips, gaps and sensors that drop out. */
function intervalRide(): ActivityRecord[] {
	const noise = createNoise(7);
	const records: ActivityRecord[] = [];
	for (let s = 3; s < 1300; s++) {
		// Recording pauses twice, once in the middle of an effort.
		if ((s > 400 && s < 460) || (s > 700 && s < 704)) continue;
		const work = s % 240 >= 120;
		const coasting = s % 97 < 4;
		records.push(
			record({
				elapsedSeconds: s,
				power:
					s % 53 === 0 ? null : coasting ? 0 : (work ? 262 : 150) + noise(40),
				heartRate: s < 60 ? null : 130 + (work ? 25 : 0) + noise(3),
				cadence: s > 1100 ? null : coasting ? 0 : (work ? 92 : 84) + noise(5),
				gradient: s % 31 === 0 ? null : (s % 200) / 11 - 3,
				lat: s % 17 === 0 ? null : 50 + s / 10000,
				lng: s % 17 === 0 ? null : 4 + s / 20000,
			}),
		);
	}
	return records;
}

/** Fractional seconds, more and less than one sample per second. */
function unevenRide(): ActivityRecord[] {
	const noise = createNoise(11);
	const records: ActivityRecord[] = [];
	let elapsedSeconds = 0;
	for (let i = 0; i < 400; i++) {
		records.push(
			record({
				elapsedSeconds,
				power: 215.5 + noise(60),
				heartRate: 140 + noise(8),
				cadence: 88.5 + noise(6),
			}),
		);
		elapsedSeconds += [0.25, 0.5, 1, 1, 2.75][i % 5];
	}
	return records;
}

const lap = (startSeconds: number, endSeconds: number): LapMarker => ({
	startSeconds,
	endSeconds,
	avgPower: null,
	avgHeartRate: null,
	avgCadence: null,
});

const rides: {
	name: string;
	records: ActivityRecord[];
	laps: LapMarker[];
	customRanges: [number, number][];
}[] = [
	{
		name: "intervals",
		records: intervalRide(),
		laps: [lap(3, 120), lap(120, 360), lap(360, 1200), lap(1200, 1299)],
		customRanges: [
			[390, 470],
			[3, 20],
			[410, 440],
			[1050, 1250],
		],
	},
	{
		name: "uneven samples",
		records: unevenRide(),
		laps: [lap(0, 100), lap(100.5, 440)],
		customRanges: [[10.25, 99.5]],
	},
	{
		name: "heart rate only",
		records: Array.from({ length: 90 }, (_, s) =>
			record({ elapsedSeconds: s, heartRate: 120 + (s % 7) }),
		),
		laps: [],
		customRanges: [[0, 45]],
	},
	{ name: "empty", records: [], laps: [], customRanges: [[0, 10]] },
];

const summaries: ActivitySummary[] = [
	{
		date: "2026-12-28",
		totalTimerTime: 7200.5,
		totalDistanceKm: 60.25,
		avgPower: 205,
		normalizedPower: 236,
		maxPower: 612,
		avgHeartRate: 146,
		maxHeartRate: 178,
		avgCadence: 87,
		normalizedCadence: 88,
		totalWork: 1476000.4,
		peak1minPower: 402,
		peak5minPower: 331,
		peak20minPower: 280,
	},
	{
		date: "2026-02-01",
		totalTimerTime: 0,
		totalDistanceKm: null,
		avgPower: null,
		normalizedPower: null,
		maxPower: null,
		avgHeartRate: null,
		maxHeartRate: null,
		avgCadence: null,
		normalizedCadence: null,
		totalWork: null,
		peak1minPower: null,
		peak5minPower: null,
		peak20minPower: null,
	},
];

const minutesInputs = ["", "2", "1.5", ".5", "0.126", "-2", "abc", "3x", " 4"];
const searches: [number, number, number][] = [
	[200, 10, 5],
	[250, 30, 5],
	[262, 60, 0],
	[240, 20, 12.5],
	[0, 10, 5],
	[200, 0, 5],
];

const fixture = {
	rides: rides.map(({ name, records, laps, customRanges }) => ({
		name,
		// seconds, power, heart rate, cadence, gradient, latitude, longitude
		records: records.map((r) => [
			r.elapsedSeconds,
			r.power,
			r.heartRate,
			r.cadence,
			r.gradient,
			r.lat,
			r.lng,
		]),
		laps,
		customRanges,
		averages: [
			[0, records.length],
			[0, 29],
			[25, 90],
			[80, 81],
		].map(([from, to]) => ({
			from,
			to,
			stats: computeAverages(records.slice(from, to)),
		})),
		searches: searches.map(([minPower, minSeconds, coastingSeconds]) => ({
			minPower,
			minSeconds,
			coastingSeconds,
			found: detectPowerIntervals(
				records,
				minPower,
				minSeconds,
				coastingSeconds,
			),
		})),
		intervals: ["", "1.5", "4"].map((minutes) => {
			const built = buildRideIntervals(
				{ records, laps },
				minutes,
				customRanges,
			);
			return {
				minutes,
				laps: built.laps,
				custom: built.custom,
				texts: summaries.map((summary) =>
					formatCopyBoxText(summary, [...built.laps, ...built.custom]),
				),
			};
		}),
		segments: gradientSegments(routePoints(records)).map((segment) => ({
			color: segment.color,
			points: segment.positions.length,
			first: segment.positions[0],
		})),
	})),
	summaries,
	minutes: minutesInputs.map((text) => ({
		text,
		seconds: parseIntervalSeconds(text),
	})),
	elapsed: [0, 59.9, 60, 754, 3600, 36061.5].map((seconds) => ({
		seconds,
		text: formatElapsedTime(seconds),
	})),
};

it("the iOS port is tested against the current ride maths", async () => {
	const text = `${JSON.stringify(fixture)}\n`;
	if (process.env.UPDATE_IOS_FIXTURES === "1") await Bun.write(FIXTURE, text);
	const file = Bun.file(FIXTURE);
	const committed = (await file.exists()) ? await file.text() : null;
	if (committed !== text) {
		throw new Error(
			`The iOS fixture rides.json is out of date. Run \`${UPDATE_COMMAND}\`, then make the Swift tests in apps/ios/Packages/FitCore pass again.`,
		);
	}
	expect(committed).toBe(text);
});
