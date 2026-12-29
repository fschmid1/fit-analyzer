import { createCipheriv } from "node:crypto";

/**
 * iGPSPORT REST access: the custom-workout library behind the iGPSPORT app,
 * which the app and the bike computer load workouts from.
 *
 * iGPSPORT publishes no API. The workout endpoints are those its own app uses,
 * as documented by https://github.com/jorge-huxley/intervalssync (MIT). The
 * sign-in is that of https://app.igpsport.com, for international accounts.
 */

/** Signs in every international account and names the region holding its data. */
const SIGN_IN_ORIGIN = "https://prod.global.igpsport.com";
/**
 * The web app's own client id and password key. Both ship in its public
 * script, so they are part of the request format and protect nothing.
 */
const SIGN_IN_CLIENT = {
	grant_type: "password",
	scope:
		"openid offline_access mobile.api user.api device.api activity.api IdentityServerApi",
	client_id: "qiwu.mobile",
	client_secret: "0d9b5544-6871-2999-13a9-59198788054b",
};
const PASSWORD_KEY = Buffer.from("c6707611ca7d4b9a2918f44292b44135", "hex");
const WORKOUTS = "/service/mobile/api/WorkOut";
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

/** A workout as the library list shows it. */
export interface IgpsportLibraryEntry {
	title: string;
	totalTime: number;
}

/** A signed-in account: its token, and the server that holds its library. */
export interface IgpsportSession {
	token: string;
	origin: string;
}

/** iGPSPORT refused the stored email or password. */
export class IgpsportAuthError extends Error {}

/** iGPSPORT answered and said no, so the request changed nothing there. */
export class IgpsportRefusedError extends Error {}

/** "Password error", the only answer that says the sign-in itself is wrong. */
const CODE_BAD_CREDENTIALS = 1002;

interface Envelope {
	code?: number;
	message?: string | null;
	data?: unknown;
}

/** The sign-in answers in OAuth style, and only its errors have a code. */
interface SignInReply extends Envelope {
	access_token?: unknown;
	baseUrl?: unknown;
}

async function call(
	label: string,
	url: string,
	init: RequestInit,
): Promise<{ status: number; body: Envelope }> {
	const res = await fetch(url, {
		...init,
		signal: AbortSignal.timeout(TIMEOUT_MS),
	});
	const body = (await res.json().catch(() => null)) as Envelope | null;
	if (body == null || typeof body !== "object") {
		throw new Error(`iGPSPORT ${label} failed: HTTP ${res.status}`);
	}
	return { status: res.status, body };
}

function encryptPassword(password: string): string {
	const cipher = createCipheriv("aes-128-ecb", PASSWORD_KEY, null);
	return cipher.update(password, "utf8", "hex") + cipher.final("hex");
}

/** The account's regional server. Never send its token outside iGPSPORT. */
function regionOrigin(baseUrl: unknown): string {
	// The web app stays on the global server when no region is named.
	if (baseUrl == null || baseUrl === "") return SIGN_IN_ORIGIN;
	const url = URL.parse(String(baseUrl));
	if (url?.protocol !== "https:" || !url.hostname.endsWith(".igpsport.com")) {
		throw new Error("iGPSPORT sign-in named an unknown server");
	}
	return url.origin;
}

/** Sign in and return the session for the calls below. */
export async function loginToIgpsport(
	username: string,
	password: string,
): Promise<IgpsportSession> {
	const { status, body } = await call(
		"sign-in",
		`${SIGN_IN_ORIGIN}/service/web-gateway/account/oauth2/tokenForWeb`,
		{
			method: "POST",
			headers: { "Content-Type": "application/json", "Accept-Language": "en" },
			body: JSON.stringify({
				...SIGN_IN_CLIENT,
				userName: username,
				password: encryptPassword(password),
			}),
		},
	);
	const { access_token: token, baseUrl } = body as SignInReply;
	if (typeof token === "string" && token) {
		return { token, origin: regionOrigin(baseUrl) };
	}

	const message = `iGPSPORT sign-in failed: ${body.message || `HTTP ${status}`}`;
	// Anything else (outage, rate limit, blocked request) may pass by itself,
	// while a rejected sign-in stops the mirror until the athlete reconnects.
	throw body.code === CODE_BAD_CREDENTIALS
		? new IgpsportAuthError(message)
		: new Error(message);
}

async function workoutCall(
	{ token, origin }: IgpsportSession,
	label: string,
	path: string,
	body?: unknown,
): Promise<unknown> {
	const { status, body: envelope } = await call(
		label,
		`${origin}${WORKOUTS}${path}`,
		{
			method: body === undefined ? "GET" : "POST",
			headers: {
				Authorization: `Bearer ${token}`,
				"Content-Type": "application/json",
			},
			...(body === undefined ? {} : { body: JSON.stringify(body) }),
		},
	);
	if (status >= 400 || envelope.code !== 0) {
		const message = `iGPSPORT ${label} failed: ${envelope.message || `HTTP ${status}`}`;
		// After a server error the request may still have been carried out.
		throw status < 500 && typeof envelope.code === "number" && envelope.code
			? new IgpsportRefusedError(message)
			: new Error(message);
	}
	return envelope.data;
}

/**
 * Every custom workout in the athlete's library, by id. Throws rather than
 * return part of it: a workout missing here would be uploaded again.
 */
export async function listIgpsportWorkouts(
	session: IgpsportSession,
): Promise<Map<number, IgpsportLibraryEntry>> {
	const library = new Map<number, IgpsportLibraryEntry>();
	for (let page = 1; page <= MAX_PAGES; page++) {
		const data = await workoutCall(
			session,
			"workout list",
			`/CustomWorkout?PageIndex=${page}&PageSize=${PAGE_SIZE}`,
		);
		const { items, total } = readPage(data);
		const before = library.size;
		for (const item of items) {
			const id = Number(item?.workoutId ?? item?.id);
			if (!Number.isSafeInteger(id) || id <= 0) {
				throw new Error("iGPSPORT returned a workout without an id");
			}
			library.set(id, {
				title: String(item.title ?? ""),
				totalTime: Number(item.totalTime),
			});
		}
		// A short page does not mean the last one: the server may cap the size.
		if (library.size === total) return library;
		if (library.size === before) {
			if (total != null && library.size < total) {
				throw new Error(
					`iGPSPORT listed only ${library.size} of ${total} workouts`,
				);
			}
			return library;
		}
	}
	throw new Error("iGPSPORT workout list did not end");
}

type ListItem = Partial<
	Record<"workoutId" | "id" | "title" | "totalTime", unknown>
>;

function readPage(data: unknown): { items: ListItem[]; total: number | null } {
	if (Array.isArray(data)) return { items: data, total: null };
	const page = data as { items?: unknown; total?: unknown } | null | undefined;
	const total = typeof page?.total === "number" ? page.total : null;
	if (Array.isArray(page?.items)) return { items: page.items, total };
	if (page?.items == null && total === 0) return { items: [], total };
	throw new Error("iGPSPORT returned an unexpected workout list");
}

/** Create a workout, or replace the one with `existingId`. Returns its id. */
export async function saveIgpsportWorkout(
	session: IgpsportSession,
	workout: IgpsportWorkout,
	existingId: number | null,
): Promise<number> {
	const data = (await workoutCall(session, "upload", "/EditCustomWorkOut", {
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
	session: IgpsportSession,
	id: number,
): Promise<void> {
	// Known clients disagree on whether the id goes in the query or the body.
	await workoutCall(session, "delete", `/CustomWorkOutDel?id=${id}`, { id });
}

function withUuids(steps: IgpsportStep[]): IgpsportStep[] {
	return steps.map((step) => ({
		...step,
		uuid: crypto.randomUUID(),
		...(step.steps ? { steps: withUuids(step.steps) } : {}),
	}));
}
