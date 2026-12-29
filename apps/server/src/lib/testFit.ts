import { Encoder } from "@garmin/fitsdk";

const FILE_ID = 0;
const SESSION = 18;
const LAP = 19;
const RECORD = 20;

const SEMICIRCLES_PER_DEGREE = 2 ** 31 / 180;

/** A small valid .fit ride for tests: one record per second and one lap. */
export function encodeTestFit(startIso: string, seconds = 90): ArrayBuffer {
	const start = new Date(startIso);
	const at = (offset: number) => new Date(start.getTime() + offset * 1000);
	const totals = {
		startTime: start,
		timestamp: at(seconds - 1),
		totalElapsedTime: seconds,
		totalTimerTime: seconds,
		totalDistance: seconds * 9,
		avgPower: 200,
		avgHeartRate: 140,
		avgCadence: 88,
	};

	const encoder = new Encoder();
	encoder.writeMesg({
		mesgNum: FILE_ID,
		type: "activity",
		manufacturer: "development",
		timeCreated: start,
	});
	for (let i = 0; i < seconds; i++) {
		encoder.writeMesg({
			mesgNum: RECORD,
			timestamp: at(i),
			power: 200 + (i % 10),
			heartRate: 140,
			cadence: 88,
			enhancedSpeed: 9,
			positionLat: Math.round((48 + i / 10_000) * SEMICIRCLES_PER_DEGREE),
			positionLong: Math.round(7.8 * SEMICIRCLES_PER_DEGREE),
		});
	}
	encoder.writeMesg({ mesgNum: LAP, ...totals });
	encoder.writeMesg({
		mesgNum: SESSION,
		...totals,
		sport: "cycling",
		maxPower: 209,
		maxHeartRate: 140,
	});
	return new Uint8Array(encoder.close()).buffer;
}
