import type { AthleteProfile } from "@fit-analyzer/shared";

export type ProfileEdits = Partial<AthleteProfile>;

/** Whether two profile fields hold the same value; focus areas ignore order. */
function sameValue(a: unknown, b: unknown): boolean {
	if (Array.isArray(a) && Array.isArray(b)) {
		return a.length === b.length && a.every((item) => b.includes(item));
	}
	return a === b;
}

export function isSameProfile(a: AthleteProfile, b: AthleteProfile): boolean {
	return (Object.keys(a) as (keyof AthleteProfile)[]).every((field) =>
		sameValue(a[field], b[field]),
	);
}

/** Drop the edits that `submitted` stored, keeping any made since. */
export function settleProfileEdits(
	edits: ProfileEdits,
	submitted: AthleteProfile,
): ProfileEdits {
	return Object.fromEntries(
		Object.entries(edits).filter(
			([field, value]) =>
				!sameValue(value, submitted[field as keyof AthleteProfile]),
		),
	);
}
