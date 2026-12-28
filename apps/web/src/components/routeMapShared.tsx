import L, { type LatLngBoundsExpression, type LatLngTuple } from "leaflet";
import { useEffect, useMemo } from "react";
import { Marker, Polyline, useMap } from "react-leaflet";
import { type GradientPoint, gradientSegments } from "../lib/geo";

interface GradientRouteProps {
	points: GradientPoint[];
	weight: number;
	opacity: number;
}

/** The track, coloured by gradient. */
export function GradientRoute({ points, weight, opacity }: GradientRouteProps) {
	const segments = useMemo(() => gradientSegments(points), [points]);
	return (
		<>
			{segments.map(({ color, positions }, i) => (
				<Polyline
					// biome-ignore lint/suspicious/noArrayIndexKey: segments have no identity of their own
					key={i}
					positions={positions}
					pathOptions={{ color, weight, opacity }}
				/>
			))}
		</>
	);
}

export function FitBounds({ coords }: { coords: LatLngTuple[] }) {
	const map = useMap();
	useEffect(() => {
		if (coords.length >= 2) {
			const bounds = coords as LatLngBoundsExpression;
			map.fitBounds(bounds, { padding: [20, 20] });
		}
	}, [map, coords]);
	return null;
}

function bearing(a: LatLngTuple, b: LatLngTuple): number {
	const aLat = (a[0] * Math.PI) / 180;
	const bLat = (b[0] * Math.PI) / 180;
	const dLng = ((b[1] - a[1]) * Math.PI) / 180;
	const y = Math.sin(dLng) * Math.cos(bLat);
	const x =
		Math.cos(aLat) * Math.sin(bLat) -
		Math.sin(aLat) * Math.cos(bLat) * Math.cos(dLng);
	return ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
}

const startIcon = L.divIcon({
	className: "route-anim-marker",
	html: '<div style="width:14px;height:14px;border-radius:50%;background:#22c55e;border:2px solid #101114;box-shadow:0 0 0 2px rgba(34,197,94,0.4),0 1px 2px rgba(0,0,0,0.6);"></div>',
	iconSize: [14, 14],
	iconAnchor: [7, 7],
});

const endIcon = (heading: number): L.DivIcon =>
	L.divIcon({
		className: "route-anim-end",
		html: `<div style="width:24px;height:24px;display:flex;align-items:center;justify-content:center;transform:rotate(${heading}deg);filter:drop-shadow(0 1px 2px rgba(0,0,0,0.6));"><svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="#ef4444" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12 L19 12"/><path d="M13 6 L19 12 L13 18"/></svg></div>`,
		iconSize: [24, 24],
		iconAnchor: [12, 12],
	});

interface DirectionIndicatorsProps {
	coords: LatLngTuple[];
}

export function DirectionIndicators({ coords }: DirectionIndicatorsProps) {
	const {
		start,
		end,
		bearing: endBearing,
	} = useMemo(() => {
		if (coords.length < 2) {
			return { start: null, end: null, bearing: 0 };
		}
		return {
			start: coords[0],
			end: coords[coords.length - 1],
			bearing: bearing(coords[coords.length - 2], coords[coords.length - 1]),
		};
	}, [coords]);

	if (!start || !end) return null;

	return (
		<>
			<Marker position={start} icon={startIcon} interactive={false} />
			<Marker position={end} icon={endIcon(endBearing)} interactive={false} />
		</>
	);
}

interface FlowingRouteOverlayProps {
	coords: LatLngTuple[];
}

export function FlowingRouteOverlay({ coords }: FlowingRouteOverlayProps) {
	if (coords.length < 2) return null;
	return (
		<Polyline
			positions={coords}
			className="route-flow-line"
			pathOptions={{
				color: "#f3f4f6",
				weight: 2,
				opacity: 0.9,
				dashArray: "4 10",
				lineCap: "round",
				lineJoin: "round",
			}}
		/>
	);
}
