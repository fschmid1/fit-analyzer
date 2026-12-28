import type {
	ProfileChangeSource,
	ZoneOverride,
	ZonesResponse,
} from "@fit-analyzer/shared";
import {
	POWER_ZONE_BANDS,
	HR_ZONE_BANDS,
	resolveZones,
	applyZoneOverrides,
} from "@fit-analyzer/shared";
import { getAthleteProfile } from "./athleteProfile.js";
import { computeAllTimeEstimates } from "./athleteStats.js";
import { athleteZonesRepo } from "./athleteZones.js";
import { buildZoneDiff, profileChangesRepo } from "./profileChanges.js";
import { db } from "../db.js";

const maxHrStmt = db.prepare(
	"SELECT MAX(CAST(json_extract(summary, '$.maxHeartRate') AS INTEGER)) as maxHr FROM activities WHERE user_id = ? AND json_extract(summary, '$.maxHeartRate') IS NOT NULL",
);

export function getUserEstimates(userId: string): {
	estimatedFtp: number | null;
	estimatedMaxHr: number | null;
} {
	const { estimatedFtp } = computeAllTimeEstimates(userId, null);
	const row = maxHrStmt.get(userId) as { maxHr: number | null } | undefined;
	return { estimatedFtp, estimatedMaxHr: row?.maxHr ?? null };
}

export interface ResolvedFtp {
	watts: number;
	source: "profile" | "estimated";
}

/** The athlete's own FTP when set, otherwise the estimate from their rides. */
export function resolveFtp(userId: string): ResolvedFtp | null {
	const profileFtp = getAthleteProfile(userId).ftp;
	if (profileFtp != null) return { watts: profileFtp, source: "profile" };
	const { estimatedFtp } = computeAllTimeEstimates(userId, null);
	return estimatedFtp != null
		? { watts: estimatedFtp, source: "estimated" }
		: null;
}

interface ProfileRef {
	ftp: number | null;
	maxHr: number | null;
}

/**
 * Build a ZonesResponse for a user: resolve reference values (profile or
 * estimate), derive default zones, then apply any per-user overrides.
 */
function buildZonesResponse(
	profile: ProfileRef,
	estimates: { estimatedFtp: number | null; estimatedMaxHr: number | null },
	overrides: {
		powerZonesOverride: (ZoneOverride | null)[] | null;
		hrZonesOverride: (ZoneOverride | null)[] | null;
	} | null,
): ZonesResponse {
	const ftp = profile.ftp ?? estimates.estimatedFtp;
	const maxHr = profile.maxHr ?? estimates.estimatedMaxHr;

	if (
		ftp == null &&
		maxHr == null &&
		!overrides?.powerZonesOverride &&
		!overrides?.hrZonesOverride
	) {
		return {
			ftp: null,
			maxHr: null,
			source: "none",
			powerZones: [],
			hrZones: [],
			powerZonesOverridden: false,
			hrZonesOverridden: false,
		};
	}

	const source: ZonesResponse["source"] =
		profile.ftp != null || profile.maxHr != null ? "profile" : "estimated";

	const derivedPower = ftp != null ? resolveZones(POWER_ZONE_BANDS, ftp) : [];
	const derivedHr = maxHr != null ? resolveZones(HR_ZONE_BANDS, maxHr) : [];

	const power = applyZoneOverrides(
		derivedPower,
		overrides?.powerZonesOverride ?? null,
	);
	const hr = applyZoneOverrides(derivedHr, overrides?.hrZonesOverride ?? null);

	return {
		ftp,
		maxHr,
		source,
		powerZones: power.zones,
		hrZones: hr.zones,
		powerZonesOverridden: power.anyOverridden,
		hrZonesOverridden: hr.anyOverridden,
	};
}

/** The athlete's current zones, custom overrides applied. */
export function getUserZones(userId: string): ZonesResponse {
	return buildZonesResponse(
		getAthleteProfile(userId),
		getUserEstimates(userId),
		athleteZonesRepo.get(userId),
	);
}

/** Override entries by zone index; a null entry keeps that zone derived. */
type ZoneOverrides = (ZoneOverride | null)[];

/**
 * Replace the overrides of the given sides and log the change. An omitted side
 * stays as it is; null clears it back to derived defaults.
 */
export function changeZoneOverrides(
	userId: string,
	source: ProfileChangeSource,
	changes: { power?: ZoneOverrides | null; hr?: ZoneOverrides | null },
): ZonesResponse {
	const before = athleteZonesRepo.get(userId);
	const after = athleteZonesRepo.upsert(
		userId,
		changes.power === undefined ? before.powerZonesOverride : changes.power,
		changes.hr === undefined ? before.hrZonesOverride : changes.hr,
	);
	profileChangesRepo.append(
		userId,
		source,
		buildZoneDiff(
			before,
			after,
			changes.power !== undefined,
			changes.hr !== undefined,
		),
	);
	return getUserZones(userId);
}

/** Clear every override and log the sides that had one. */
export function resetZoneOverrides(
	userId: string,
	source: ProfileChangeSource,
): ZonesResponse {
	const before = athleteZonesRepo.get(userId);
	athleteZonesRepo.reset(userId);
	profileChangesRepo.append(
		userId,
		source,
		buildZoneDiff(
			before,
			{ powerZonesOverride: null, hrZonesOverride: null },
			before.powerZonesOverride != null,
			before.hrZonesOverride != null,
		),
	);
	return getUserZones(userId);
}
