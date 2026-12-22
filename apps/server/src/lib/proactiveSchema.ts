/**
 * DDL for the proactive coach tables. Shared by db.ts and testDb.ts so the
 * in-memory test schema matches production.
 */
export const PROACTIVE_SCHEMA = `
  CREATE TABLE IF NOT EXISTS coach_triggers (
    id              TEXT PRIMARY KEY,
    user_id         TEXT NOT NULL,
    kind            TEXT NOT NULL,
    dedupe_key      TEXT NOT NULL,
    payload         TEXT NOT NULL,
    status          TEXT NOT NULL DEFAULT 'pending',
    attempts        INTEGER NOT NULL DEFAULT 0,
    next_attempt_at TEXT,
    outcome         TEXT,
    checkin_id      TEXT,
    created_at      TEXT NOT NULL,
    processed_at    TEXT,
    UNIQUE(user_id, dedupe_key)
  );
  CREATE INDEX IF NOT EXISTS idx_coach_triggers_status
    ON coach_triggers(status, next_attempt_at, created_at);

  CREATE TABLE IF NOT EXISTS coach_checkins (
    id          TEXT PRIMARY KEY,
    user_id     TEXT NOT NULL,
    trigger_id  TEXT NOT NULL UNIQUE,
    kind        TEXT NOT NULL,
    title       TEXT NOT NULL,
    body        TEXT NOT NULL,
    tool_calls  TEXT NOT NULL DEFAULT '[]',
    subject     TEXT NOT NULL,
    status      TEXT NOT NULL DEFAULT 'unread',
    push_status TEXT NOT NULL DEFAULT 'none',
    pushed_at   TEXT,
    push_error  TEXT,
    created_at  TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_coach_checkins_user_created
    ON coach_checkins(user_id, created_at DESC, id DESC);
  CREATE INDEX IF NOT EXISTS idx_coach_checkins_user_status
    ON coach_checkins(user_id, status);
`;
