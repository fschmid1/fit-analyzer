import type { TrainerMessage } from "@fit-analyzer/shared";
import type { Database } from "bun:sqlite";

/**
 * One-time data migrations out of superseded storage. Each one removes its
 * source in the same transaction, so it cannot run again and undo a later
 * delete by the athlete, and an interrupted run leaves the source intact.
 */

/**
 * Move the `trainer_chats.messages` JSON blobs into `trainer_messages` rows. A
 * blob that cannot be moved completely is left as it is, since it is the only
 * copy of its messages.
 */
export function migrateLegacyChatMessages(db: Database): void {
	const hasBlobColumn = db
		.prepare(
			"SELECT 1 FROM pragma_table_info('trainer_chats') WHERE name = 'messages'",
		)
		.get();
	if (!hasBlobColumn) return;

	const chats = db
		.prepare(
			"SELECT id, messages FROM trainer_chats WHERE messages IS NOT NULL AND messages != '[]'",
		)
		.all() as Array<{ id: string; messages: string }>;
	const migratedStmt = db.prepare(
		"SELECT 1 FROM trainer_messages WHERE chat_id = ? LIMIT 1",
	);
	const insertStmt = db.prepare(
		`INSERT INTO trainer_messages (id, chat_id, role, content, created_at)
		 VALUES (?, ?, ?, ?, ?)`,
	);
	const clearStmt = db.prepare(
		"UPDATE trainer_chats SET messages = '[]' WHERE id = ?",
	);

	for (const chat of chats) {
		try {
			db.transaction(() => {
				const messages = JSON.parse(chat.messages) as TrainerMessage[];
				if (!migratedStmt.get(chat.id)) {
					for (const m of messages) {
						insertStmt.run(m.id, chat.id, m.role, m.content, m.createdAt);
					}
				}
				clearStmt.run(chat.id);
			})();
		} catch (error) {
			console.warn(
				`[db] Kept the legacy messages of chat ${chat.id}, which could not be migrated:`,
				error,
			);
		}
	}
}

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
