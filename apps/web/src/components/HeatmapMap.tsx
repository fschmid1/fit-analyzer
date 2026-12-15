import type { HeatmapPoint } from "@fit-analyzer/shared";
import L from "leaflet";
import "leaflet.heat";
import { useEffect, useRef } from "react";
import { MapContainer, useMap } from "react-leaflet";
import { BasemapLayer, basemapMapOptions } from "./BasemapLayer";

type HeatLayer = L.Layer & {
	setLatLngs(latlngs: L.LatLngExpression[]): HeatLayer;
	setOptions(options: Record<string, unknown>): HeatLayer;
	redraw(): HeatLayer;
};

function heatLayer(
	latlngs: L.LatLngExpression[],
	options: Record<string, unknown>,
): HeatLayer {
	// biome-ignore lint/suspicious/noExplicitAny: leaflet.heat has no TS types
	return (L as any).heatLayer(latlngs, options) as HeatLayer;
}

interface HeatmapMapProps {
	points: HeatmapPoint[];
}

function HeatLayerComponent({ points }: { points: HeatmapPoint[] }) {
	const map = useMap();
	const layerRef = useRef<HeatLayer | null>(null);

	// biome-ignore lint/correctness/useExhaustiveDependencies: layer created once, data updated in separate effect
	useEffect(() => {
		const arr: [number, number, number][] = points.map((p) => [
			p.lat,
			p.lng,
			1,
		]);
		const layer = heatLayer(arr, {
			radius: 5,
			blur: 5,
			maxZoom: 16,
			gradient: {
				0.4: "green",
				0.6: "yellow",
				0.8: "orange",
				1.0: "red",
			},
		});
		layer.addTo(map);
		layerRef.current = layer;

		return () => {
			map.removeLayer(layer);
		};
	}, [map]);

	useEffect(() => {
		const layer = layerRef.current;
		if (!layer) return;
		const arr: [number, number, number][] = points.map((p) => [
			p.lat,
			p.lng,
			1,
		]);
		layer.setLatLngs(arr);
	}, [points]);

	return null;
}

interface FitBoundsProps {
	points: HeatmapPoint[];
}

function FitBounds({ points }: FitBoundsProps) {
	const map = useMap();
	useEffect(() => {
		if (points.length >= 2) {
			const lats = points.map((p) => p.lat);
			const lngs = points.map((p) => p.lng);
			const bounds: [[number, number], [number, number]] = [
				[Math.min(...lats), Math.min(...lngs)],
				[Math.max(...lats), Math.max(...lngs)],
			];
			map.fitBounds(bounds, { padding: [20, 20] });
		} else if (points.length === 1) {
			map.setView([points[0].lat, points[0].lng], 13);
		}
	}, [map, points]);
	return null;
}

export function HeatmapMap({ points }: HeatmapMapProps) {
	if (points.length === 0) return null;

	return (
		<div className="relative isolate h-[420px] w-full overflow-hidden rounded-2xl border border-[rgba(255,255,255,0.10)] bg-[#1c1e23]/40 sm:h-[520px]">
			<MapContainer
				center={[points[0].lat, points[0].lng]}
				zoom={13}
				className="h-full w-full"
				zoomControl={false}
				{...basemapMapOptions}
			>
				<BasemapLayer />
				<FitBounds points={points} />
				<HeatLayerComponent points={points} />
			</MapContainer>
		</div>
	);
}
