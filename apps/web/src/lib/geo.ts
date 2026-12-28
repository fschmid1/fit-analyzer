export interface LatLng {
	lat: number;
	lng: number;
}

export interface GradientPoint extends LatLng {
	gradient: number;
}

export interface GradientSegment {
	color: string;
	positions: [number, number][];
}

const EARTH_RADIUS_M = 6371000;

export function haversineMeters(a: LatLng, b: LatLng): number {
	const rad = Math.PI / 180;
	const sinDLat = Math.sin(((b.lat - a.lat) * rad) / 2);
	const sinDLng = Math.sin(((b.lng - a.lng) * rad) / 2);
	const h =
		sinDLat * sinDLat +
		Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * sinDLng * sinDLng;
	return 2 * EARTH_RADIUS_M * Math.asin(Math.sqrt(h));
}

export function gradientColor(gradient: number): string {
	if (gradient < 4) return "#22c55e";
	if (gradient < 8) return "#eab308";
	if (gradient < 12) return "#f97316";
	return "#ef4444";
}

/**
 * Split a track into runs of one gradient colour, so a map draws one line per
 * run instead of one per GPS point. Neighbouring runs share their joint point.
 */
export function gradientSegments(points: GradientPoint[]): GradientSegment[] {
	const segments: GradientSegment[] = [];
	for (let i = 1; i < points.length; i++) {
		const a = points[i - 1];
		const b = points[i];
		const color = gradientColor((a.gradient + b.gradient) / 2);
		const last = segments[segments.length - 1];
		if (last?.color === color) {
			last.positions.push([b.lat, b.lng]);
		} else {
			segments.push({
				color,
				positions: [
					[a.lat, a.lng],
					[b.lat, b.lng],
				],
			});
		}
	}
	return segments;
}

/** South-west and north-east corners, or null without points. */
export function boundsOf(
	points: LatLng[],
): [[number, number], [number, number]] | null {
	if (points.length === 0) return null;
	let south = Number.POSITIVE_INFINITY;
	let west = Number.POSITIVE_INFINITY;
	let north = Number.NEGATIVE_INFINITY;
	let east = Number.NEGATIVE_INFINITY;
	for (const { lat, lng } of points) {
		if (lat < south) south = lat;
		if (lat > north) north = lat;
		if (lng < west) west = lng;
		if (lng > east) east = lng;
	}
	return [
		[south, west],
		[north, east],
	];
}
