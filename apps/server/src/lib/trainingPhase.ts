export interface TrainingPhase {
	name: "Base" | "Build" | "Peak" | "Taper" | "Race week" | "Race complete";
	description: string;
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/** Whole days from `today` to `date` (both YYYY-MM-DD), or null if invalid. */
export function daysUntil(date: string, today: string): number | null {
	if (!DATE_RE.test(date)) return null;
	const days = (Date.parse(date) - Date.parse(today)) / 86_400_000;
	return Number.isNaN(days) ? null : Math.round(days);
}

/** The training phase an athlete is in, given the days left to their event. */
export function phaseFor(daysRemaining: number): TrainingPhase {
	if (daysRemaining >= 84) {
		return {
			name: "Base",
			description:
				"Build aerobic capacity with mostly Zone 2 volume. Add 1-2 short threshold or VO2max sessions per week.",
		};
	}
	if (daysRemaining >= 56) {
		return {
			name: "Build",
			description:
				"Increase intensity: introduce sweet-spot and threshold work. Keep long Z2 rides for endurance.",
		};
	}
	if (daysRemaining >= 28) {
		return {
			name: "Peak",
			description:
				"Race-specific intensity at goal pace. Reduce overall volume; sharpen with race-pace intervals.",
		};
	}
	if (daysRemaining >= 7) {
		return {
			name: "Taper",
			description:
				"Cut volume ~40-60%. Keep short intensity touches to stay sharp. Prioritise sleep and nutrition.",
		};
	}
	if (daysRemaining >= 0) {
		return {
			name: "Race week",
			description:
				"Minimal volume, mostly easy spinning. Final dress-rehab session 2-3 days out. Stay calm and fuelled.",
		};
	}
	return {
		name: "Race complete",
		description:
			"The event date has passed. Plan recovery (1-2 weeks easy) and reassess the next goal.",
	};
}
