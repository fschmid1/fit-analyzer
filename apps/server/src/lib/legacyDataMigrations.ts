import type { Database } from "bun:sqlite";

/**
 * One-time data migrations out of superseded storage. Each one removes its
 * source in the same transaction, so it cannot run again and undo a later
 * delete by the athlete, and an interrupted run leaves the source intact.
 */

/** Move `hae_health_history` into the per-source `health_daily_history`. */
export function migrateLegacyHaeHistory(db: Database): void {
	const legacy = db
		.prepare(
			"SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'hae_health_history'",
		)
		.get();
	if (!legacy) return;
	db.transaction(() => {
		db.exec(`
			INSERT INTO health_daily_history (user_id, source, date, data, updated_at)
			SELECT user_id, 'health_auto_export', date, data, updated_at
			FROM hae_health_history
			WHERE true
			ON CONFLICT(user_id, source, date) DO NOTHING
		`);
		db.exec("DROP TABLE hae_health_history");
	})();
}

/** Move the waxed-chain-scoped topic into the shared `ntfy_topic`. */
export function migrateLegacyNtfyTopic(db: Database): void {
	db.exec(`
		UPDATE user_settings
		   SET ntfy_topic = CASE WHEN ntfy_topic = '' THEN waxed_chain_ntfy_topic
		                         ELSE ntfy_topic END,
		       waxed_chain_ntfy_topic = ''
		 WHERE waxed_chain_ntfy_topic != ''
	`);
}
