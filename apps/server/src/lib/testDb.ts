import { Database } from "bun:sqlite";
import { PROACTIVE_SCHEMA } from "./proactiveSchema.js";

/**
 * Create an in-memory SQLite database with the trainer_chats, trainer_messages,
 * trainer_attachments, athlete_zones, and profile_changes schema. Used by repo
 * tests so they never touch disk.
 */
export function createTestDb(): Database {
	const database = new Database(":memory:");
	database.exec("PRAGMA foreign_keys = ON");
	database.exec(`
		CREATE TABLE trainer_chats (
			id TEXT PRIMARY KEY,
			activity_id TEXT NOT NULL,
			user_id TEXT NOT NULL,
			name TEXT NOT NULL DEFAULT 'Thread 1',
			coach_model TEXT,
			context_tokens INTEGER,
			created_at TEXT NOT NULL DEFAULT (datetime('now')),
			updated_at TEXT NOT NULL DEFAULT (datetime('now'))
		);
		CREATE TABLE trainer_messages (
			id TEXT PRIMARY KEY,
			chat_id TEXT NOT NULL REFERENCES trainer_chats(id) ON DELETE CASCADE,
			role TEXT NOT NULL,
			content TEXT NOT NULL,
			created_at TEXT NOT NULL DEFAULT (datetime('now')),
			tool_calls TEXT,
			attachments TEXT
		);
		CREATE INDEX idx_trainer_messages_chat_id
			ON trainer_messages(chat_id);
		CREATE INDEX idx_trainer_messages_chat_created
			ON trainer_messages(chat_id, created_at, id);
		CREATE TABLE trainer_attachments (
			id         TEXT PRIMARY KEY,
			user_id    TEXT NOT NULL,
			kind       TEXT NOT NULL,
			name       TEXT NOT NULL,
			media_type TEXT NOT NULL,
			bytes      INTEGER NOT NULL,
			width      INTEGER NOT NULL,
			height     INTEGER NOT NULL,
			data       BLOB NOT NULL,
			created_at TEXT NOT NULL DEFAULT (datetime('now'))
		);
		CREATE INDEX idx_trainer_attachments_user
			ON trainer_attachments(user_id);
		CREATE TABLE athlete_zones (
			user_id TEXT PRIMARY KEY,
			power_zones_override TEXT,
			hr_zones_override TEXT,
			updated_at TEXT NOT NULL DEFAULT (datetime('now'))
		);
		CREATE TABLE profile_changes (
			id TEXT PRIMARY KEY,
			user_id TEXT NOT NULL,
			source TEXT NOT NULL,
			changes TEXT NOT NULL,
			created_at TEXT NOT NULL DEFAULT (datetime('now'))
		);
		CREATE INDEX idx_profile_changes_user_created
			ON profile_changes(user_id, created_at DESC, id);
		CREATE TABLE cross_training_sessions (
			id                 TEXT PRIMARY KEY,
			user_id            TEXT NOT NULL,
			date               TEXT NOT NULL,
			start_time         TEXT,
			sport              TEXT NOT NULL,
			name               TEXT NOT NULL,
			duration_seconds   INTEGER NOT NULL,
			elapsed_seconds    INTEGER,
			distance_meters    REAL,
			avg_heart_rate     INTEGER,
			max_heart_rate     INTEGER,
			training_load      REAL,
			kg_lifted          REAL,
			description        TEXT,
			tags               TEXT NOT NULL DEFAULT '[]',
			source             TEXT NOT NULL,
			source_activity_id TEXT NOT NULL,
			created_at         TEXT NOT NULL DEFAULT (datetime('now'))
		);
		CREATE UNIQUE INDEX idx_cross_training_sessions_source
			ON cross_training_sessions(user_id, source, source_activity_id);
		CREATE INDEX idx_cross_training_sessions_user_date
			ON cross_training_sessions(user_id, date);
		CREATE TABLE training_notes (
			id           TEXT PRIMARY KEY,
			user_id      TEXT NOT NULL,
			type         TEXT NOT NULL,
			text         TEXT NOT NULL,
			until_date   TEXT,
			written_date TEXT NOT NULL,
			author       TEXT NOT NULL,
			week_key     TEXT,
			created_at   TEXT NOT NULL DEFAULT (datetime('now')),
			updated_at   TEXT NOT NULL DEFAULT (datetime('now'))
		);
		CREATE INDEX idx_training_notes_user_type_date
			ON training_notes(user_id, type, written_date DESC);
		CREATE UNIQUE INDEX idx_training_notes_narrative_week
			ON training_notes(user_id, week_key)
			WHERE type = 'narrative' AND week_key IS NOT NULL;
		CREATE TABLE plan_refresh_log (
			id         TEXT PRIMARY KEY,
			user_id    TEXT NOT NULL,
			week_key   TEXT NOT NULL,
			week_start TEXT,
			summary    TEXT NOT NULL,
			tool_calls TEXT NOT NULL DEFAULT '[]',
			created_at TEXT NOT NULL DEFAULT (datetime('now')),
			updated_at TEXT NOT NULL DEFAULT (datetime('now')),
			UNIQUE(user_id, week_key)
		);
		CREATE INDEX idx_plan_refresh_log_user_week
			ON plan_refresh_log(user_id, week_key DESC);
		CREATE TABLE user_settings (
			user_id TEXT PRIMARY KEY,
			training_timezone TEXT,
			apple_health_last_sync_at TEXT,
			proactive_enabled INTEGER NOT NULL DEFAULT 0,
			proactive_kinds TEXT NOT NULL DEFAULT '{"rideDebrief":true,"readiness":true,"missedWorkout":true}',
			proactive_push INTEGER NOT NULL DEFAULT 1,
			proactive_quiet_start TEXT NOT NULL DEFAULT '22:00',
			proactive_quiet_end TEXT NOT NULL DEFAULT '07:00',
			proactive_max_pushes_per_day INTEGER NOT NULL DEFAULT 2,
			proactive_push_opens TEXT NOT NULL DEFAULT 'web',
			proactive_missed_check_date TEXT,
			proactive_processed_date TEXT,
			proactive_processed_count INTEGER NOT NULL DEFAULT 0
		);
		CREATE TABLE health_daily_history (
			user_id TEXT NOT NULL,
			source TEXT NOT NULL,
			date TEXT NOT NULL,
			data TEXT NOT NULL,
			updated_at TEXT NOT NULL DEFAULT (datetime('now')),
			PRIMARY KEY (user_id, source, date)
		);
		CREATE TABLE google_tokens (
			user_id TEXT PRIMARY KEY,
			tz TEXT,
			calendar_id TEXT
		);
		CREATE TABLE intervals_icu_connections (
			user_id TEXT PRIMARY KEY,
			api_key TEXT,
			key_valid INTEGER
		);
	`);
	database.exec(PROACTIVE_SCHEMA);
	return database;
}
