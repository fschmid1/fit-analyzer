import type { ToolDefinition } from "@fit-analyzer/shared";
import { computeTrainingLoad } from "../trainingLoad.js";
import { daysUntil, phaseFor } from "../trainingPhase.js";
import { todayInTrainingTimezone } from "../trainingToday.js";
import type { ToolHandler } from "./registry.js";

interface WeatherResult {
	tempMax: number | null;
	tempMin: number | null;
	feelsLikeMax: number | null;
	humidityMax: number | null;
	precip: number | null;
	windMax: number | null;
}

async function fetchWeather(
	lat: number,
	lng: number,
): Promise<WeatherResult | null> {
	const today = new Date().toISOString().split("T")[0];
	const baseUrl = "https://api.open-meteo.com/v1/forecast";
	const url = new URL(baseUrl);
	url.searchParams.set("latitude", String(lat));
	url.searchParams.set("longitude", String(lng));
	url.searchParams.set("start_date", today);
	url.searchParams.set("end_date", today);
	url.searchParams.set(
		"daily",
		"temperature_2m_max,temperature_2m_min,apparent_temperature_max,relative_humidity_2m_max,precipitation_sum,wind_speed_10m_max",
	);
	url.searchParams.set("timezone", "auto");

	try {
		const response = await fetch(url, {
			headers: { Accept: "application/json" },
			signal: AbortSignal.timeout(10_000),
		});
		if (!response.ok) return null;
		const data = (await response.json()) as {
			daily?: {
				time?: string[];
				temperature_2m_max?: number[];
				temperature_2m_min?: number[];
				apparent_temperature_max?: number[];
				relative_humidity_2m_max?: number[];
				precipitation_sum?: number[];
				wind_speed_10m_max?: number[];
			};
		};
		const daily = data.daily;
		if (!daily?.time?.[0]) return null;
		return {
			tempMax: daily.temperature_2m_max?.[0] ?? null,
			tempMin: daily.temperature_2m_min?.[0] ?? null,
			feelsLikeMax: daily.apparent_temperature_max?.[0] ?? null,
			humidityMax: daily.relative_humidity_2m_max?.[0] ?? null,
			precip: daily.precipitation_sum?.[0] ?? null,
			windMax: daily.wind_speed_10m_max?.[0] ?? null,
		};
	} catch {
		return null;
	}
}

interface Recommendation {
	type: string;
	intensity: string;
	duration: number;
	rationale: string;
}
function computeRecommendation(
	tsb: number,
	phase: string | null,
	weather: WeatherResult | null,
	availableMinutes: number,
): Recommendation {
	const badWeather =
		weather != null &&
		((weather.precip != null && weather.precip > 5) ||
			(weather.windMax != null && weather.windMax > 40));

	const heatStress =
		weather != null &&
		weather.tempMax != null &&
		(weather.tempMax >= 28 ||
			(weather.feelsLikeMax != null && weather.feelsLikeMax >= 30));
	const humidStress =
		weather != null && weather.humidityMax != null && weather.humidityMax >= 80;
	const hydrationNote =
		heatStress || humidStress
			? " Prioritise hydration and consider riding in cooler hours."
			: "";

	if (tsb < -25 && badWeather) {
		return {
			type: "Rest day",
			intensity: "Z0",
			duration: 0,
			rationale:
				"TSB is very negative and weather is poor — ideal recovery opportunity.",
		};
	}

	if (tsb < -25) {
		return {
			type: "Recovery ride",
			intensity: "Z1",
			duration: Math.min(availableMinutes, 45),
			rationale: `TSB is very negative — prioritise recovery with easy spinning.${hydrationNote}`,
		};
	}

	if (tsb < -10 && badWeather) {
		return {
			type: "Indoor trainer or easy ride",
			intensity: "Z1-Z2",
			duration: Math.min(availableMinutes, 60),
			rationale: `Fatigued and weather isn't great — keep it easy or ride indoors.${hydrationNote}`,
		};
	}

	if (tsb < -10) {
		return {
			type: "Endurance ride",
			intensity: "Z2",
			duration: Math.min(availableMinutes, 90),
			rationale: `Moderate fatigue — stick to Zone 2 endurance.${hydrationNote}`,
		};
	}

	if (phase === "Peak" || phase === "Taper") {
		return {
			type: "VO2max or race-pace intervals",
			intensity: "Z5",
			duration: Math.min(availableMinutes, 75),
			rationale: `${phase} phase — sharpen with high-intensity, low-volume work.${hydrationNote}`,
		};
	}

	if (tsb <= 0 && (phase === "Build" || phase === "Base")) {
		return {
			type: "Sweet spot or threshold intervals",
			intensity: "Z3-Z4",
			duration: Math.min(availableMinutes, 90),
			rationale: `Productive fatigue — threshold or sweet spot work is appropriate.${hydrationNote}`,
		};
	}

	if (tsb > 15) {
		return {
			type: "Hard workout or long ride",
			intensity: "Z3-Z5",
			duration: Math.min(availableMinutes, 120),
			rationale: `Well-rested — good day for a demanding session.${hydrationNote}`,
		};
	}

	if (tsb > 0) {
		return {
			type: "VO2max or long endurance",
			intensity: "Z2-Z5",
			duration: Math.min(availableMinutes, 90),
			rationale: `Rested — consider intensity or extended endurance.${hydrationNote}`,
		};
	}

	return {
		type: "Moderate ride",
		intensity: "Z2-Z3",
		duration: Math.min(availableMinutes, 75),
		rationale: `Balanced training stress — a moderate session fits.${hydrationNote}`,
	};
}
export const rideRecommendationDefinition: ToolDefinition = {
	name: "ride_recommendation",
	description:
		"Recommend today's optimal ride based on current training load, weather forecast, and event timeline.",
	parameters: {
		type: "object",
		properties: {
			lat: {
				type: "number",
				description: "Latitude for weather forecast",
			},
			lng: {
				type: "number",
				description: "Longitude for weather forecast",
			},
			availableMinutes: {
				type: "number",
				description: "Available time in minutes (default 60)",
			},
			eventDate: {
				type: "string",
				description: "Target event date for phase context",
			},
		},
		required: [],
	},
};

export const rideRecommendationHandler: ToolHandler = async (args, context) => {
	const userId = context.userId;
	const availableMinutes =
		typeof args.availableMinutes === "number" && args.availableMinutes > 0
			? Math.min(300, Math.floor(args.availableMinutes))
			: 60;

	const eventDate =
		typeof args.eventDate === "string" ? args.eventDate.trim() : "";
	const daysRemaining = daysUntil(eventDate, todayInTrainingTimezone(userId));
	const phase = daysRemaining != null ? phaseFor(daysRemaining).name : null;

	const { ctl, atl, tsb, form } = computeTrainingLoad(userId, 1).current;

	const lat =
		typeof args.lat === "number" && Number.isFinite(args.lat) ? args.lat : null;
	const lng =
		typeof args.lng === "number" && Number.isFinite(args.lng) ? args.lng : null;
	const weather =
		lat != null && lng != null ? await fetchWeather(lat, lng) : null;

	const recommendation = computeRecommendation(
		tsb,
		phase,
		weather,
		availableMinutes,
	);

	const content = [
		`Recommendation: ${recommendation.type}`,
		`Intensity: ${recommendation.intensity}`,
		`Duration: ${recommendation.duration > 0 ? `${recommendation.duration} min` : "Rest"}`,
		`Rationale: ${recommendation.rationale}`,
		"",
		`Training load: CTL ${ctl} \u00b7 ATL ${atl} \u00b7 TSB ${tsb} (${form})`,
		phase ? `Training phase: ${phase}` : null,
		weather
			? `Weather: ${weather.tempMax ?? "?"}\u00B0C / ${weather.tempMin ?? "?"}\u00B0C, precip ${weather.precip ?? "?"}mm, wind ${weather.windMax ?? "?"}km/h`
			: null,
	]
		.filter(Boolean)
		.join("\n");

	return {
		id: "",
		name: "ride_recommendation",
		content,
		display: {
			recommendation: recommendation.type,
			rationale: recommendation.rationale,
			intensity: recommendation.intensity,
			duration: recommendation.duration,
			weather: weather
				? {
						tempMax: weather.tempMax,
						tempMin: weather.tempMin,
						precip: weather.precip,
						windMax: weather.windMax,
					}
				: null,
			trainingLoad: {
				ctl,
				atl,
				tsb,
				form,
			},
			phase,
		},
	};
};
