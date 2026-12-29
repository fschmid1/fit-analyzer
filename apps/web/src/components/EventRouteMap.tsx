import type { LatLngTuple } from "leaflet";
import { useMemo } from "react";
import { MapContainer } from "react-leaflet";
import { BasemapLayer, basemapMapOptions } from "./BasemapLayer";
import {
	DirectionIndicators,
	FitBounds,
	FlowingRouteOverlay,
	GradientRoute,
} from "./routeMapShared";
import { routeStats } from "../lib/routeStats";

function formatDistance(m: number): string {
	if (m < 1000) return `${Math.round(m)} m`;
	return `${(m / 1000).toFixed(1)} km`;
}

function formatElevation(m: number): string {
	return `${Math.round(m)} m`;
}

interface EventRouteMapProps {
	coordinates: ([number, number] | [number, number, number])[];
}

export function EventRouteMap({ coordinates }: EventRouteMapProps) {
	const stats = useMemo(() => routeStats(coordinates), [coordinates]);
	const coords = useMemo(
		() => stats.points.map((p) => [p.lat, p.lng] as LatLngTuple),
		[stats.points],
	);

	if (coords.length < 2) return null;

	return (
		<div className="h-[300px] w-full relative">
			<MapContainer
				center={coords[0]}
				zoom={13}
				className="h-full w-full"
				zoomControl={false}
				{...basemapMapOptions}
			>
				<BasemapLayer />
				<FitBounds coords={coords} />
				<GradientRoute points={stats.points} weight={3} opacity={0.85} />
				<FlowingRouteOverlay coords={coords} />
				<DirectionIndicators coords={coords} />
			</MapContainer>
			<div className="absolute bottom-2 left-2 z-[1000] flex gap-3">
				<span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-xs font-medium bg-black/50 text-[#f3f4f6] backdrop-blur-sm border border-white/10">
					{formatDistance(stats.distanceM)}
				</span>
				<span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-xs font-medium bg-black/50 text-[#f3f4f6] backdrop-blur-sm border border-white/10">
					{formatElevation(stats.gainM)} D+
				</span>
				<span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-xs font-medium bg-black/50 text-[#f3f4f6] backdrop-blur-sm border border-white/10">
					{formatElevation(stats.minEle)}–{formatElevation(stats.maxEle)}
				</span>
			</div>
		</div>
	);
}
