import type { LucideIcon } from "lucide-react";
import { useSpringScale } from "../lib/useGestureSpring";
import { animated } from "@react-spring/web";

interface MetricCardProps {
	icon: LucideIcon;
	label: string;
	value: string | number;
	unit: string;
	subValue?: string;
	color: string;
}

export function MetricCard({
	icon: Icon,
	label,
	value,
	unit,
	subValue,
	color,
}: MetricCardProps) {
	const pressGesture = useSpringScale({ scaleDown: 0.97 });

	return (
		<animated.div
			{...pressGesture}
			className="flex min-w-0 items-center gap-4 p-4 bg-[#1c1d19]/70 backdrop-blur-md border border-[rgba(255,255,255,0.08)] rounded-2xl hover:border-[rgba(255,255,255,0.12)] transition-[border-color] duration-200 cursor-default"
		>
			<div
				className="flex items-center justify-center w-11 h-11 rounded-xl shrink-0"
				style={{ backgroundColor: `${color}20` }}
			>
				<Icon className="w-5 h-5" style={{ color }} />
			</div>
			<div className="min-w-0">
				<p className="text-xs font-medium text-[#a5a499] uppercase tracking-wider">
					{label}
				</p>
				<div className="flex flex-wrap items-baseline gap-x-1.5 gap-y-0.5">
					<p className="min-w-0 text-2xl font-bold text-[#f1f0ea]">{value}</p>
					<p className="text-sm text-[#a5a499]">{unit}</p>
				</div>
				{subValue && (
					<p className="text-xs text-[#a5a499] mt-0.5">{subValue}</p>
				)}
			</div>
		</animated.div>
	);
}
