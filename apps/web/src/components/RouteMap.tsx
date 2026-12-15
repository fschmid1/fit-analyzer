import type { ActivityRecord } from "@fit-analyzer/shared";
import type { LatLngTuple } from "leaflet";
import { ChevronDown, Map as MapIcon } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { MapContainer, Polyline } from "react-leaflet";
import { BasemapLayer, basemapMapOptions } from "./BasemapLayer";
import {
	DirectionIndicators,
	FitBounds,
	FlowingRouteOverlay,
	gradientColor,
} from "./routeMapShared";

interface Point {
	lat: number;
	lng: number;
	gradient: number;
}

function pointsFromRecords(records: ActivityRecord[]): Point[] {
	const result: Point[] = [];
	for (const r of records) {
		if (r.lat != null && r.lng != null) {
			result.push({ lat: r.lat, lng: r.lng, gradient: r.gradient ?? 0 });
		}
	}
	return result;
}

function pointsForRange(
	records: ActivityRecord[],
	range: [number, number],
): Point[] {
	const [start, end] = range;
	const result: Point[] = [];
	for (const r of records) {
		if (
			r.elapsedSeconds >= start &&
			r.elapsedSeconds <= end &&
			r.lat != null &&
			r.lng != null
		) {
			result.push({ lat: r.lat, lng: r.lng, gradient: r.gradient ?? 0 });
		}
	}
	return result;
}

interface RouteMapProps {
	records: ActivityRecord[];
	selectionRange: [number, number] | null;
}

export function RouteMap({ records, selectionRange }: RouteMapProps) {
	const [expanded, setExpanded] = useState(false);

	const allPoints = useMemo(() => pointsFromRecords(records), [records]);
	const allCoords: LatLngTuple[] = useMemo(
		() => allPoints.map((p) => [p.lat, p.lng] as LatLngTuple),
		[allPoints],
	);

	const selectedPoints = useMemo(() => {
		if (!selectionRange) return null;
		const pts = pointsForRange(records, selectionRange);
		return pts.length >= 2 ? pts : null;
	}, [records, selectionRange]);

	const hasGps = allPoints.length >= 2;

	const toggle = useCallback(() => setExpanded((prev) => !prev), []);

	useEffect(() => {
		if (!hasGps && expanded) setExpanded(false);
	}, [hasGps, expanded]);

	if (!hasGps) return null;

	return (
		<div className="mx-6 mb-4 rounded-xl border border-[rgba(255,255,255,0.08)] overflow-hidden shrink-0">
			<button
				type="button"
				onClick={toggle}
				className="w-full flex items-center justify-between px-4 py-3 bg-[#1c1d19] hover:bg-[#272823] transition-colors"
			>
				<div className="flex items-center gap-2">
					<MapIcon size={16} stroke="#c5e86c" />
					<span className="text-sm font-medium text-[#f1f0ea]">Route</span>
					<span className="text-xs text-[#a5a499]">
						{allPoints.length.toLocaleString()} track points
					</span>
				</div>
				<ChevronDown
					size={18}
					className={`text-[#a5a499] transition-transform duration-200 ${expanded ? "rotate-180" : ""}`}
				/>
			</button>
			{expanded && (
				<div className="h-[800px] w-full relative">
					<MapContainer
						center={allCoords[0]}
						zoom={13}
						className="h-full w-full"
						zoomControl={false}
						{...basemapMapOptions}
					>
						<BasemapLayer />
						<FitBounds coords={allCoords} />
						{allPoints.slice(0, -1).map((a, i) => {
							const b = allPoints[i + 1];
							const avgGrad = (a.gradient + b.gradient) / 2;
							return (
								<Polyline
									// biome-ignore lint/suspicious/noArrayIndexKey: immutable segments
									key={`seg-${i}`}
									positions={[
										[a.lat, a.lng],
										[b.lat, b.lng],
									]}
									pathOptions={{
										color: gradientColor(avgGrad),
										weight: 3,
										opacity: 0.85,
									}}
								/>
							);
						})}
						{selectedPoints?.slice(0, -1).map((a, i) => {
							const b = selectedPoints[i + 1];
							const avgGrad = (a.gradient + b.gradient) / 2;
							return (
								<Polyline
									// biome-ignore lint/suspicious/noArrayIndexKey: immutable segments
									key={`sel-${i}`}
									positions={[
										[a.lat, a.lng],
										[b.lat, b.lng],
									]}
									pathOptions={{
										color: gradientColor(avgGrad),
										weight: 5,
										opacity: 1,
									}}
								/>
							);
						})}
						<FlowingRouteOverlay coords={allCoords} />
						<DirectionIndicators coords={allCoords} />
					</MapContainer>
				</div>
			)}
		</div>
	);
}
