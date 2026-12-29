import { createRemoteJWKSet, errors, jwtVerify } from "jose";
import type { UserIdentity } from "./getUserId.js";

const FETCH_TIMEOUT_MS = 5_000;
const CLOCK_TOLERANCE_SECONDS = 30;

/**
 * Asymmetric only. Authentik signs with HS256 and the client secret when the
 * provider has no signing key; such tokens cannot be checked against a JWKS.
 */
const ALGORITHMS = ["RS256", "RS384", "RS512", "ES256", "ES384", "ES512"];

/** The token itself is unacceptable: the client has to sign in again. */
export class OidcTokenError extends Error {}

/** The issuer could not be reached: says nothing about the token. */
export class OidcUnavailableError extends Error {}

export interface OidcConfig {
	issuer: string;
	audience: string;
}

export type OidcVerifier = (token: string) => Promise<UserIdentity>;

interface Issuer {
	issuer: string;
	keys: ReturnType<typeof createRemoteJWKSet>;
}

const withoutTrailingSlash = (url: string) => url.replace(/\/+$/, "");

function describe(error: unknown): string {
	return error instanceof Error ? error.message : String(error);
}

async function discover(configuredIssuer: string): Promise<Issuer> {
	const base = withoutTrailingSlash(configuredIssuer);
	const response = await fetch(`${base}/.well-known/openid-configuration`, {
		signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
	});
	if (!response.ok) {
		throw new Error(`OIDC discovery answered ${response.status}`);
	}
	const document = (await response.json()) as {
		issuer?: unknown;
		jwks_uri?: unknown;
	};
	if (
		typeof document.issuer !== "string" ||
		withoutTrailingSlash(document.issuer) !== base
	) {
		throw new Error(
			`OIDC discovery names issuer ${String(document.issuer)}, expected ${configuredIssuer}`,
		);
	}
	if (typeof document.jwks_uri !== "string") {
		throw new Error("OIDC discovery has no jwks_uri");
	}
	return {
		issuer: document.issuer,
		// Caches the keys, and refetches (rate-limited) on an unknown key id so a
		// key rotation needs no restart.
		keys: createRemoteJWKSet(new URL(document.jwks_uri), {
			timeoutDuration: FETCH_TIMEOUT_MS,
		}),
	};
}

/** Whether jose rejected the token, as opposed to failing to get the keys. */
function isTokenRejection(error: unknown): boolean {
	return (
		error instanceof errors.JOSEError &&
		!(error instanceof errors.JWKSTimeout) &&
		!(error instanceof errors.JWKSInvalid) &&
		// jose reports a non-200 or unparsable JWKS response as its base class.
		error.code !== errors.JOSEError.code
	);
}

/**
 * Build a verifier for access tokens of one issuer and audience. The discovery
 * document is fetched on first use and kept; a failed fetch is retried by the
 * next request.
 */
export function createOidcVerifier(config: OidcConfig): OidcVerifier {
	let issuerPromise: Promise<Issuer> | null = null;

	const getIssuer = () => {
		issuerPromise ??= discover(config.issuer).catch((error) => {
			issuerPromise = null;
			throw new OidcUnavailableError(describe(error));
		});
		return issuerPromise;
	};

	return async (token) => {
		const { issuer, keys } = await getIssuer();
		const { payload } = await jwtVerify(token, keys, {
			issuer,
			audience: config.audience,
			algorithms: ALGORITHMS,
			requiredClaims: ["exp"],
			clockTolerance: CLOCK_TOLERANCE_SECONDS,
		}).catch((error) => {
			throw isTokenRejection(error)
				? new OidcTokenError(describe(error))
				: new OidcUnavailableError(describe(error));
		});

		const username = payload.preferred_username;
		if (typeof username !== "string" || !username) {
			throw new OidcTokenError("Token has no preferred_username claim");
		}
		return {
			username,
			email: typeof payload.email === "string" ? payload.email : "",
			name: typeof payload.name === "string" ? payload.name : "",
		};
	};
}
