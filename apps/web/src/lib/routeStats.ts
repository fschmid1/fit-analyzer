import { type GradientPoint, haversineMeters } from "./geo";

interface RoutePoint extends GradientPoint {
	ele: number;
}

export interface RouteStats {
	points: RoutePoint[];
	distanceM: number;
	minEle: number;
	maxEle: number;
	gainM: number;
}

/** Gradients, distance and climbing of a route. All 0 without elevation. */
export function routeStats(
	coordinates: ([number, number] | [number, number, number])[],
): RouteStats {
	const pts: { lat: number; lng: number; ele: number | null }[] =
		coordinates.map((c) => ({
			lat: c[0],
			lng: c[1],
			ele: c.length >= 3 ? (c[2] ?? null) : null,
		}));

	const hasElevation = pts.some((p) => p.ele != null);
	if (!hasElevation) {
		return {
			points: pts.map((p) => ({ lat: p.lat, lng: p.lng, ele: 0, gradient: 0 })),
			distanceM: 0,
			minEle: 0,
			maxEle: 0,
			gainM: 0,
		};
	}

	const result: RoutePoint[] = [];
	let totalDist = 0;
	let minE = Number.POSITIVE_INFINITY;
	let maxE = Number.NEGATIVE_INFINITY;
	let gain = 0;

	for (let i = 0; i < pts.length; i++) {
		let gradient = 0;
		const curEle = pts[i].ele;
		if (curEle != null) {
			if (curEle < minE) minE = curEle;
			if (curEle > maxE) maxE = curEle;
		}

		if (i > 0) {
			const prevEle = pts[i - 1].ele;
			if (curEle != null && prevEle != null) {
				const horiz = haversineMeters(pts[i - 1], pts[i]);
				totalDist += horiz;
				if (horiz > 0) {
					gradient = ((curEle - prevEle) / horiz) * 100;
				}
				const diff = curEle - prevEle;
				if (diff > 0) gain += diff;
			}
		}
		result.push({
			lat: pts[i].lat,
			lng: pts[i].lng,
			ele: curEle ?? 0,
			gradient,
		});
	}

	return {
		points: result,
		distanceM: totalDist,
		minEle: Number.isFinite(minE) ? minE : 0,
		maxEle: Number.isFinite(maxE) ? maxE : 0,
		gainM: gain,
	};
}
