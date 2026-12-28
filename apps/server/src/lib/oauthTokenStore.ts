import type { Database } from "bun:sqlite";
import type { OAuth2TokenStore, StoredToken } from "./oauth2.js";

interface TokenRow {
	user_id: string;
	access_token: string;
	refresh_token: string;
	expires_at: number;
	provider_user_id: number | null;
	scope: string;
}

/**
 * Token store over a provider's token table. The tables share the token
 * columns; `providerIdColumn` names the provider-side user id where there is
 * one. A reconnect updates the row in place, so provider-specific columns
 * (Wahoo's webhook flag, Google's calendar) survive it.
 */
export function createOAuthTokenStore(
	db: Database,
	table: string,
	providerIdColumn: string | null,
): OAuth2TokenStore {
	const select = `SELECT user_id, access_token, refresh_token, expires_at, scope,
	        ${providerIdColumn ?? "NULL"} AS provider_user_id
	   FROM ${table}`;
	const getStmt = db.prepare<TokenRow, [string]>(`${select} WHERE user_id = ?`);
	const getByProviderStmt = providerIdColumn
		? db.prepare<TokenRow, [number]>(`${select} WHERE ${providerIdColumn} = ?`)
		: null;
	const upsertStmt = db.prepare(
		`INSERT INTO ${table}
		   (user_id, access_token, refresh_token, expires_at, scope, updated_at
		    ${providerIdColumn ? `, ${providerIdColumn}` : ""})
		 VALUES (?, ?, ?, ?, ?, datetime('now') ${providerIdColumn ? ", ?" : ""})
		 ON CONFLICT(user_id) DO UPDATE SET
		   access_token = excluded.access_token,
		   refresh_token = excluded.refresh_token,
		   expires_at = excluded.expires_at,
		   scope = excluded.scope,
		   ${providerIdColumn ? `${providerIdColumn} = excluded.${providerIdColumn},` : ""}
		   updated_at = excluded.updated_at`,
	);
	const updateStmt = db.prepare(
		`UPDATE ${table}
		    SET access_token = ?, refresh_token = ?, expires_at = ?, updated_at = datetime('now')
		  WHERE user_id = ?`,
	);
	const deleteStmt = db.prepare(`DELETE FROM ${table} WHERE user_id = ?`);

	const toToken = (row: TokenRow | null | undefined): StoredToken | null =>
		row
			? {
					userId: row.user_id,
					accessToken: row.access_token,
					refreshToken: row.refresh_token,
					expiresAt: row.expires_at,
					providerUserId: row.provider_user_id,
					scope: row.scope,
				}
			: null;

	return {
		get: (userId) => toToken(getStmt.get(userId)),
		getByProviderUserId: (id) => toToken(getByProviderStmt?.get(id)),
		upsert: (token) => {
			upsertStmt.run(
				token.userId,
				token.accessToken,
				token.refreshToken,
				token.expiresAt,
				token.scope,
				...(providerIdColumn ? [token.providerUserId] : []),
			);
		},
		updateTokens: (userId, accessToken, refreshToken, expiresAt) => {
			updateStmt.run(accessToken, refreshToken, expiresAt, userId);
		},
		delete: (userId) => {
			deleteStmt.run(userId);
		},
	};
}
