const SPORT_NAMES: Record<string, string> = {
	WeightTraining: "Strength training",
	Crossfit: "CrossFit",
	Run: "Run",
	Swim: "Swim",
	Rowing: "Row",
	Yoga: "Yoga",
	Walk: "Walk",
	Hike: "Hike",
	VirtualRide: "Virtual ride",
	Workout: "Workout",
};

/** What a session is called when its source gave it no name. */
export function sportName(sport: string): string {
	return SPORT_NAMES[sport] ?? sport;
}
