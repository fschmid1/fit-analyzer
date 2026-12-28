import { db } from "../db.js";

/** The per-user notification topic, shared by every notification. */

const getTopicStmt = db.prepare<{ ntfy_topic: string }, [string]>(
	"SELECT ntfy_topic FROM user_settings WHERE user_id = ?",
);

const upsertTopicStmt = db.prepare(
	`INSERT INTO user_settings (user_id, ntfy_topic) VALUES (?, ?)
	   ON CONFLICT(user_id) DO UPDATE SET ntfy_topic = excluded.ntfy_topic`,
);

/** The user's notification topic, or "" when none is configured. */
export function getNtfyTopic(userId: string): string {
	return getTopicStmt.get(userId)?.ntfy_topic ?? "";
}

export function updateNtfyTopic(userId: string, topic: string): void {
	upsertTopicStmt.run(userId, topic.trim());
}
