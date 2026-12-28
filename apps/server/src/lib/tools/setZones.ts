import type {
	ToolDefinition,
	ZoneOverride,
	ZonesResponse,
} from "@fit-analyzer/shared";
import {
	formatZoneRange,
	isZoneOverride,
	normalizeZoneOverride,
} from "@fit-analyzer/shared";
import { toolError, type ToolHandler } from "./registry.js";
import { changeZoneOverrides, resetZoneOverrides } from "../zonesService.js";

/**
 * Coerce raw tool args into a sparse override array. Null/undefined entries
 * mean "no override for this index — keep derived" and are stored as null.
 * Invalid entries (wrong shape) cause the whole call to fail. `null` upper
 * is normalized to Infinity.
 */
function coerceZones(raw: unknown): (ZoneOverride | null)[] | null {
	if (!Array.isArray(raw)) return null;
	const result: (ZoneOverride | null)[] = [];
	for (const entry of raw) {
		if (entry == null) {
			result.push(null);
			continue;
		}
		if (!isZoneOverride(entry)) return null;
		result.push(normalizeZoneOverride(entry));
	}
	return result;
}

function formatZones(
	zones: ZonesResponse,
	sides: { power: boolean; hr: boolean },
): string[] {
	return [
		...(sides.power
			? [
					"Power zones:",
					...zones.powerZones.map(
						(z) => `  ${z.name}: ${formatZoneRange(z, "W")}`,
					),
				]
			: []),
		...(sides.hr
			? [
					"Heart rate zones:",
					...zones.hrZones.map(
						(z) => `  ${z.name}: ${formatZoneRange(z, " bpm")}`,
					),
				]
			: []),
	];
}

function zonesDisplay(zones: ZonesResponse) {
	return {
		powerZones: zones.powerZones,
		hrZones: zones.hrZones,
		powerZonesOverridden: zones.powerZonesOverridden,
		hrZonesOverridden: zones.hrZonesOverridden,
	};
}

export const setZonesDefinition: ToolDefinition = {
	name: "set_zones",
	description:
		"Set custom power and/or heart-rate zone overrides for the athlete. Each zone is an absolute range {name, lower, upper}. Pass an array aligned to the standard zone order (Z1, Z2, …, top). Omit a side to leave it unchanged. Use reset_zones to return to derived defaults. Always ask for confirmation before setting zones.",
	parameters: {
		type: "object",
		properties: {
			powerZones: {
				type: "array",
				description:
					"Custom power zones (absolute watts) as {name, lower, upper} aligned to the standard 7-zone order. Omit to leave power zones unchanged.",
				items: {
					type: "object",
					description: "A single power zone: {name, lower, upper}",
					properties: {
						name: { type: "string", description: "Zone name" },
						lower: {
							type: "number",
							description: "Inclusive lower bound in watts",
						},
						upper: {
							type: "number",
							description: "Exclusive upper bound in watts",
						},
					},
				},
			},
			hrZones: {
				type: "array",
				description:
					"Custom heart-rate zones (absolute bpm) as {name, lower, upper} aligned to the standard 6-zone order. Omit to leave HR zones unchanged.",
				items: {
					type: "object",
					description: "A single heart-rate zone: {name, lower, upper}",
					properties: {
						name: { type: "string", description: "Zone name" },
						lower: {
							type: "number",
							description: "Inclusive lower bound in bpm",
						},
						upper: {
							type: "number",
							description: "Exclusive upper bound in bpm",
						},
					},
				},
			},
		},
		required: [],
	},
};

export const setZonesHandler: ToolHandler = async (args, context) => {
	const hasPower = args.powerZones !== undefined;
	const hasHr = args.hrZones !== undefined;

	if (!hasPower && !hasHr) {
		return toolError(
			"set_zones",
			"Provide powerZones and/or hrZones to update.",
		);
	}

	const power = hasPower ? coerceZones(args.powerZones) : undefined;
	const hr = hasHr ? coerceZones(args.hrZones) : undefined;

	if (power === null) {
		return toolError(
			"set_zones",
			"powerZones must be an array of {name, lower, upper} objects aligned to the standard zone order.",
		);
	}
	if (hr === null) {
		return toolError(
			"set_zones",
			"hrZones must be an array of {name, lower, upper} objects aligned to the standard zone order.",
		);
	}

	const zones = changeZoneOverrides(context.userId, "set_zones", { power, hr });

	return {
		id: "",
		name: "set_zones",
		content: [
			"Custom zones saved:",
			...formatZones(zones, { power: hasPower, hr: hasHr }),
		].join("\n"),
		display: zonesDisplay(zones),
	};
};

export const resetZonesDefinition: ToolDefinition = {
	name: "reset_zones",
	description:
		"Clear all custom zone overrides and return to derived defaults (computed from FTP and max HR). Use this when the athlete wants to discard hand-set zones.",
	parameters: {
		type: "object",
		properties: {},
		required: [],
	},
};

export const resetZonesHandler: ToolHandler = async (_args, context) => {
	const zones = resetZoneOverrides(context.userId, "reset_zones");

	return {
		id: "",
		name: "reset_zones",
		content: [
			"Custom zones cleared — back to derived defaults.",
			...formatZones(zones, {
				power: zones.powerZones.length > 0,
				hr: zones.hrZones.length > 0,
			}),
		].join("\n"),
		display: zonesDisplay(zones),
	};
};
