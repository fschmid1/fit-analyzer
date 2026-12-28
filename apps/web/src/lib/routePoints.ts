import type { ActivityRecord } from "@fit-analyzer/shared";
import type { GradientPoint } from "./geo";

/**
 * The GPS points of a ride. `indexRange` is an inclusive range of record
 * indices, the unit the chart selection uses; it is not elapsed seconds.
 */
export function routePoints(
	records: ActivityRecord[],
	indexRange?: [number, number] | null,
): GradientPoint[] {
	const slice = indexRange
		? records.slice(indexRange[0], indexRange[1] + 1)
		: records;
	const points: GradientPoint[] = [];
	for (const r of slice) {
		if (r.lat != null && r.lng != null) {
			points.push({ lat: r.lat, lng: r.lng, gradient: r.gradient ?? 0 });
		}
	}
	return points;
}
