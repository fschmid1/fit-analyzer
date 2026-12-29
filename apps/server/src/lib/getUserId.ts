import { HTTPException } from "hono/http-exception";

export interface UserIdentity {
	username: string;
	email: string;
	name: string;
}

/**
 * Passed as Hono's `env` by the token listener (`tokenListener.ts`) once it has
 * verified a Bearer token. A client cannot set it: it never comes from request
 * data.
 */
export interface TokenBindings {
	tokenIdentity: UserIdentity;
}

/**
 * A structural type so this works with any Hono context (and with the
 * lightweight test doubles used in oauth2.test.ts).
 */
export interface AuthentikContext {
	req: { header: (name: string) => string | undefined };
	env?: unknown;
}

/**
 * Who is making this request, or null when nobody is authenticated.
 *
 * There are two identity sources, chosen by the listener the request arrived
 * on and never by the request's contents:
 *
 * - The main listener sits behind the Authentik proxy, which injects the
 *   `x-authentik-*` headers on every authenticated request.
 * - The token listener bypasses that proxy. There the identity is the verified
 *   Bearer token's, and the headers are ignored because anyone can send them.
 *
 * Read identity through this function or `getUserId`, never from the headers.
 */
export function getIdentity(c: AuthentikContext): UserIdentity | null {
	const bindings = c.env as Partial<TokenBindings> | undefined;
	if (bindings?.tokenIdentity) return bindings.tokenIdentity;

	const username = c.req.header("x-authentik-username");
	if (!username) return null;
	return {
		username,
		email: c.req.header("x-authentik-email") || "",
		name: c.req.header("x-authentik-name") || "",
	};
}

/**
 * The authenticated user's id. Throws an HTTPException that Hono answers with
 * a JSON 401 when there is none, so routes need no try/catch.
 */
export function getUserId(c: AuthentikContext): string {
	const identity = getIdentity(c);
	if (!identity) {
		const message = "Missing x-authentik-username header";
		throw new HTTPException(401, {
			message,
			res: Response.json({ error: message }, { status: 401 }),
		});
	}
	return identity.username;
}
