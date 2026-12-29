/**
 * iGPSPORT REST access: the custom-workout library behind the iGPSPORT app,
 * which the app and the bike computer load workouts from.
 *
 * iGPSPORT publishes no API. These are the endpoints its own app uses, as
 * documented by https://github.com/jorge-huxley/intervalssync (MIT), for
 * accounts on the international service.
 */

const BASE = "https://prod.en.igpsport.com/service";
const WORKOUTS = "/mobile/api/WorkOut";
const TIMEOUT_MS = 30_000;
const PAGE_SIZE = 50;
/** A backstop against a list endpoint that ignores the page number. */
const MAX_PAGES = 100;

export interface IgpsportTarget {
	unit:
		| "PercentOfFTP"
		| "PowerCustom"
		| "HeartRateCustom"
		| "HeartRate"
		| "Cadence";
	value?: number;
	minValue?: number;
	maxValue?: number;
}

export interface IgpsportStep {
	type: "Step" | "Repetition";
	name: string;
	uuid?: string;
	intensityClass: "WarmUp" | "Active" | "Rest" | "CoolDown";
	/** iGPSPORT takes this flag as a string. */
	openDuration: "true" | "false";
	length?: { unit: "Second" | "Meter" | "Repetition"; value: number };
	intensityTarget?: IgpsportTarget;
	cadenceTarget?: IgpsportTarget;
	steps?: IgpsportStep[];
}

export interface IgpsportWorkout {
	title: string;
	description: string;
	totalTime: number;
	workoutType: "bike";
	sportBigType: 1;
	allowDeletion: true;
	structure: IgpsportStep[];
}

/** iGPSPORT refused the stored email or password. */
export class IgpsportAuthError extends Error {}

interface Envelope {
	code?: number;
	message?: string | null;
	data?: unknown;
}

async function call(
	label: string,
	path: string,
	init: RequestInit,
): Promise<{ status: number; body: Envelope }> {
	const res = await fetch(`${BASE}${path}`, {
		...init,
		signal: AbortSignal.timeout(TIMEOUT_MS),
	});
	const body = (await res.json().catch(() => null)) as Envelope | null;
	if (body == null || typeof body !== "object") {
		throw new Error(`iGPSPORT ${label} failed: HTTP ${res.status}`);
	}
	return { status: res.status, body };
}

/** Sign in and return the bearer token for the calls below. */
export async function loginToIgpsport(
	username: string,
	password: string,
): Promise<string> {
	const { status, body } = await call("sign-in", "/auth/account/login", {
		method: "POST",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify({ appId: "igpsport-web", username, password }),
	});
	const token = (body.data as { access_token?: unknown } | null | undefined)
		?.access_token;
	if (typeof token === "string" && token) return token;

	const message = `iGPSPORT sign-in failed: ${body.message || `HTTP ${status}`}`;
	// An outage or a rate limit says nothing about the password.
	if (status >= 500 || status === 429) throw new Error(message);
	throw new IgpsportAuthError(message);
}

async function workoutCall(
	token: string,
	label: string,
	path: string,
	body?: unknown,
): Promise<unknown> {
	const { status, body: envelope } = await call(label, `${WORKOUTS}${path}`, {
		method: body === undefined ? "GET" : "POST",
		headers: {
			Authorization: `Bearer ${token}`,
			"Content-Type": "application/json",
		},
		...(body === undefined ? {} : { body: JSON.stringify(body) }),
	});
	if (status >= 400 || envelope.code !== 0) {
		throw new Error(
			`iGPSPORT ${label} failed: ${envelope.message || `HTTP ${status}`}`,
		);
	}
	return envelope.data;
}

/** Ids of every custom workout in the athlete's library. */
export async function listIgpsportWorkoutIds(
	token: string,
): Promise<Set<number>> {
	const ids = new Set<number>();
	for (let page = 1; page <= MAX_PAGES; page++) {
		const data = await workoutCall(
			token,
			"workout list",
			`/CustomWorkout?PageIndex=${page}&PageSize=${PAGE_SIZE}`,
		);
		const items = Array.isArray(data)
			? data
			: ((data as { items?: unknown } | null)?.items ?? []);
		// Reading an unknown shape as "empty" would upload everything again.
		if (!Array.isArray(items)) {
			throw new Error("iGPSPORT returned an unexpected workout list");
		}
		const before = ids.size;
		for (const item of items as { workoutId?: unknown; id?: unknown }[]) {
			const id = Number(item.workoutId ?? item.id);
			if (!Number.isSafeInteger(id) || id <= 0) {
				throw new Error("iGPSPORT returned a workout without an id");
			}
			ids.add(id);
		}
		if (items.length < PAGE_SIZE || ids.size === before) break;
	}
	return ids;
}

/** Create a workout, or replace the one with `existingId`. Returns its id. */
export async function saveIgpsportWorkout(
	token: string,
	workout: IgpsportWorkout,
	existingId: number | null,
): Promise<number> {
	const data = (await workoutCall(token, "upload", "/EditCustomWorkOut", {
		data: {
			...workout,
			structure: withUuids(workout.structure),
			...(existingId == null ? {} : { id: String(existingId) }),
		},
	})) as { workoutId?: unknown } | null;
	const id = Number(data?.workoutId ?? existingId);
	if (!Number.isSafeInteger(id) || id <= 0) {
		throw new Error("iGPSPORT upload returned no workout id");
	}
	return id;
}

export async function deleteIgpsportWorkout(
	token: string,
	id: number,
): Promise<void> {
	// Known clients disagree on whether the id goes in the query or the body.
	await workoutCall(token, "delete", `/CustomWorkOutDel?id=${id}`, { id });
}

function withUuids(steps: IgpsportStep[]): IgpsportStep[] {
	return steps.map((step) => ({
		...step,
		uuid: crypto.randomUUID(),
		...(step.steps ? { steps: withUuids(step.steps) } : {}),
	}));
}
