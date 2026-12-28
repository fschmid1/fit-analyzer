import type { LatLngTuple } from "leaflet";
import { useMemo } from "react";
import { MapContainer } from "react-leaflet";
import type { GradientPoint } from "../lib/geo";
import { BasemapLayer, basemapMapOptions } from "./BasemapLayer";
import {
	DirectionIndicators,
	FitBounds,
	FlowingRouteOverlay,
	GradientRoute,
} from "./routeMapShared";

interface RouteMapCanvasProps {
	points: GradientPoint[];
	selectedPoints: GradientPoint[] | null;
}

/** The ride's map itself, split from its toggle so Leaflet loads on demand. */
export function RouteMapCanvas({
	points,
	selectedPoints,
}: RouteMapCanvasProps) {
	const coords = useMemo(
		() => points.map((p): LatLngTuple => [p.lat, p.lng]),
		[points],
	);

	return (
		<MapContainer
			center={coords[0]}
			zoom={13}
			className="h-full w-full"
			zoomControl={false}
			{...basemapMapOptions}
		>
			<BasemapLayer />
			<FitBounds coords={coords} />
			<GradientRoute points={points} weight={3} opacity={0.85} />
			{selectedPoints && (
				<GradientRoute points={selectedPoints} weight={5} opacity={1} />
			)}
			<FlowingRouteOverlay coords={coords} />
			<DirectionIndicators coords={coords} />
		</MapContainer>
	);
}
