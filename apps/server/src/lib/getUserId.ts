import { HTTPException } from "hono/http-exception";

/**
 * Extract the authenticated user ID from the Authentik reverse-proxy header.
 *
 * Every API route is mounted behind an Authentik proxy that injects
 * `x-authentik-username` on every authenticated request. Routes call this
 * helper to pull the user; a missing header means the request did not pass
 * through the proxy (or the proxy dropped the header), so we throw an
 * HTTPException that Hono answers with a JSON 401. Routes need no try/catch.
 *
 * The parameter is a structural type so this works with any Hono context
 * (and with the lightweight test doubles used in oauth2.test.ts).
 */
export interface AuthentikContext {
	req: { header: (name: string) => string | undefined };
}

export function getUserId(c: AuthentikContext): string {
	const userId = c.req.header("x-authentik-username");
	if (!userId) {
		const message = "Missing x-authentik-username header";
		throw new HTTPException(401, {
			message,
			res: Response.json({ error: message }, { status: 401 }),
		});
	}
	return userId;
}
