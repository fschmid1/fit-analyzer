/**
 * DDL for the managed-description sync table, in one place.
 *
 * `db.ts` runs it on boot and the repository runs it against a test database,
 * so the production schema and the test schema cannot drift apart.
 */
export const STRAVA_DESCRIPTION_SCHEMA = `
  CREATE TABLE IF NOT EXISTS strava_description_sync (
    user_id             TEXT NOT NULL,
    strava_activity_id  TEXT NOT NULL,
    activity_id         TEXT NOT NULL,
    status              TEXT NOT NULL,
    rendered_text       TEXT,
    published_text      TEXT,
    rendered_hash       TEXT,
    error               TEXT,
    published_at        TEXT,
    updated_at          TEXT NOT NULL DEFAULT (datetime('now')),
    PRIMARY KEY (user_id, strava_activity_id)
  );
  CREATE INDEX IF NOT EXISTS idx_strava_description_sync_activity
    ON strava_description_sync(user_id, activity_id);
  CREATE INDEX IF NOT EXISTS idx_strava_description_sync_status
    ON strava_description_sync(status);
`;
