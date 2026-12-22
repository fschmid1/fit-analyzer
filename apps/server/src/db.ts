import { GENERAL_ACTIVITY_ID } from "@fit-analyzer/shared";
import { Database } from "bun:sqlite";
import { env } from "./env.js";
import { STRAVA_DESCRIPTION_SCHEMA } from "./lib/stravaDescriptionSchema.js";
import { PROACTIVE_SCHEMA } from "./lib/proactiveSchema.js";
import { computeRideReference } from "./lib/rideReference.js";

const DB_PATH = env.DB_PATH;
const DB_PATH_ABS = Bun.fileURLToPath(
	new URL(DB_PATH, Bun.pathToFileURL(`${process.cwd()}/`)),
);
const DB_DIRECTORY_URL = new URL(".", Bun.pathToFileURL(DB_PATH_ABS));
const DB_DIRECTORY_SENTINEL_URL = new URL(
	".db-directory-ready",
	DB_DIRECTORY_URL,
);

// Ensure the data directory exists using Bun's file API.
await Bun.write(DB_DIRECTORY_SENTINEL_URL, "");
await Bun.file(DB_DIRECTORY_SENTINEL_URL).delete();

const db = new Database(DB_PATH_ABS);

// Enable WAL mode for better concurrent read performance
db.exec("PRAGMA journal_mode = WAL");
db.exec("PRAGMA foreign_keys = ON");

function addColumn(table: string, definition: string): void {
	try {
		db.exec(`ALTER TABLE ${table} ADD COLUMN ${definition}`);
	} catch {
		/* column already exists */
	}
}

// Create tables
db.exec(`
  CREATE TABLE IF NOT EXISTS activities (
    id TEXT PRIMARY KEY,
    date TEXT NOT NULL,
    summary TEXT NOT NULL,
    records TEXT NOT NULL,
    laps TEXT NOT NULL,
    intervals TEXT NOT NULL DEFAULT '[]',
    interval_minutes TEXT NOT NULL DEFAULT '',
    custom_ranges TEXT NOT NULL DEFAULT '[]',
    user_id TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE INDEX IF NOT EXISTS idx_activities_date ON activities(date);
`);

// Migrations: add columns for existing databases
const migrations = [
	`ALTER TABLE activities ADD COLUMN intervals TEXT NOT NULL DEFAULT '[]'`,
	`ALTER TABLE activities ADD COLUMN interval_minutes TEXT NOT NULL DEFAULT ''`,
	`ALTER TABLE activities ADD COLUMN custom_ranges TEXT NOT NULL DEFAULT '[]'`,
	`ALTER TABLE activities ADD COLUMN user_id TEXT NOT NULL DEFAULT ''`,
];

for (const migration of migrations) {
	try {
		db.exec(migration);
	} catch {
		// Column already exists — ignore
	}
}

// Create index for user_id after migrations (idempotent)
db.exec(
	"CREATE INDEX IF NOT EXISTS idx_activities_user_id ON activities(user_id)",
);
db.exec(
	"CREATE INDEX IF NOT EXISTS idx_activities_user_date ON activities(user_id, date)",
);

// Completed non-ride training sessions (strength, run, swim, …) imported from
// intervals.icu as summaries. Distinct from `activities`: no records, no
// analysis — context for the coach and the athlete's history.
db.exec(`
  CREATE TABLE IF NOT EXISTS cross_training_sessions (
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
  CREATE UNIQUE INDEX IF NOT EXISTS idx_cross_training_sessions_source
    ON cross_training_sessions(user_id, source, source_activity_id);
  CREATE INDEX IF NOT EXISTS idx_cross_training_sessions_user_date
    ON cross_training_sessions(user_id, date);
`);

// Migration: session notes and tags. The create-table above carries them for
// new databases; existing ones predate them.
for (const column of ["description TEXT", "tags TEXT NOT NULL DEFAULT '[]'"]) {
	addColumn("cross_training_sessions", `${column}`);
}

// Trainer chat history tables
db.exec(`
  CREATE TABLE IF NOT EXISTS trainer_chats (
    id TEXT PRIMARY KEY,
    activity_id TEXT NOT NULL,
    user_id TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS trainer_messages (
    id TEXT PRIMARY KEY,
    chat_id TEXT NOT NULL REFERENCES trainer_chats(id) ON DELETE CASCADE,
    role TEXT NOT NULL,
    content TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE INDEX IF NOT EXISTS idx_trainer_messages_chat_id
    ON trainer_messages(chat_id);
  CREATE INDEX IF NOT EXISTS idx_trainer_messages_chat_created
    ON trainer_messages(chat_id, created_at, id);
`);

// One-time migration: move messages JSON blob → trainer_messages rows
try {
	interface LegacyChat {
		id: string;
		messages: string;
	}
	const legacyChats = db
		.prepare(
			`SELECT id, messages FROM trainer_chats WHERE messages IS NOT NULL AND messages != '[]'`,
		)
		.all() as LegacyChat[];

	if (legacyChats.length > 0) {
		const countStmt = db.prepare(
			"SELECT COUNT(*) as c FROM trainer_messages WHERE chat_id = ?",
		);
		const insertStmt = db.prepare(
			`INSERT OR IGNORE INTO trainer_messages (id, chat_id, role, content, created_at)
       VALUES (?, ?, ?, ?, ?)`,
		);

		db.transaction(() => {
			for (const chat of legacyChats) {
				const { c } = countStmt.get(chat.id) as { c: number };
				if (c > 0) continue; // already migrated

				const msgs = JSON.parse(chat.messages) as Array<{
					id: string;
					role: string;
					content: string;
					createdAt: string;
				}>;
				for (const m of msgs) {
					insertStmt.run(m.id, chat.id, m.role, m.content, m.createdAt);
				}
			}
		})();

		console.log(
			`[db] Migrated messages from ${legacyChats.length} chat(s) to trainer_messages`,
		);
	}
} catch {
	// messages column may not exist on a fresh DB — safe to ignore
}

// Migration: allow multiple threads per activity (drop unique index, re-add as non-unique)
try {
	db.exec("DROP INDEX IF EXISTS idx_trainer_chats_user_activity");
} catch {
	/* ignore */
}
db.exec(
	"CREATE INDEX IF NOT EXISTS idx_trainer_chats_user_activity ON trainer_chats(user_id, activity_id)",
);

// Migration: add name column to existing trainer_chats rows
try {
	db.exec(
		`ALTER TABLE trainer_chats ADD COLUMN name TEXT NOT NULL DEFAULT 'Thread 1'`,
	);
} catch {
	/* column already exists */
}

// Migration: add coach_model column to existing trainer_chats rows
addColumn("trainer_chats", "coach_model TEXT");

// Migration: add context_tokens column to trainer_chats (client-computed full context size)
addColumn("trainer_chats", "context_tokens INTEGER");

// Migration: add tool_calls column to trainer_messages
addColumn("trainer_messages", "tool_calls TEXT");

// Trainer chat attachments (ADR-0001): metadata row + image bytes in SQLite.
// `data` is a BLOB; referenced by trainer_messages via JSON ref lists.
db.exec(`
  CREATE TABLE IF NOT EXISTS trainer_attachments (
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
  CREATE INDEX IF NOT EXISTS idx_trainer_attachments_user
    ON trainer_attachments(user_id);
`);

// Migration: add attachments column to trainer_messages (JSON array of
// TrainerAttachmentRef — ids only, never the bytes).
addColumn("trainer_messages", "attachments TEXT");

// OAuth2 CSRF state store — shared by Strava and Wahoo flows.
// Replaces the previous in-memory `pendingStates` Maps, which were lost on
// every server restart and aborted any user mid-OAuth. Persisting states in
// the db means a callback that lands after a redeploy still resolves.
db.exec(`
  CREATE TABLE IF NOT EXISTS oauth_states (
    state       TEXT PRIMARY KEY,
    provider    TEXT NOT NULL,
    user_id     TEXT NOT NULL,
    created_at  TEXT NOT NULL DEFAULT (datetime('now')),
    expires_at  INTEGER NOT NULL
  )
`);
db.exec(
	"CREATE INDEX IF NOT EXISTS idx_oauth_states_expires ON oauth_states(expires_at)",
);

// Provider-scoped callback metadata (e.g. the browser-captured training
// timezone for the Google flow). Same TTL discipline as oauth_states.
db.exec(`
  CREATE TABLE IF NOT EXISTS oauth_state_meta (
    state      TEXT NOT NULL,
    key        TEXT NOT NULL,
    value      TEXT NOT NULL,
    expires_at INTEGER NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    PRIMARY KEY (state, key)
  )
`);

// Strava OAuth token storage
db.exec(`
  CREATE TABLE IF NOT EXISTS strava_tokens (
    user_id       TEXT PRIMARY KEY,
    access_token  TEXT NOT NULL,
    refresh_token TEXT NOT NULL,
    expires_at    INTEGER NOT NULL,
    athlete_id    INTEGER NOT NULL,
    scope         TEXT NOT NULL DEFAULT '',
    created_at    TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at    TEXT NOT NULL DEFAULT (datetime('now'))
  )
`);

// Managed description state for one Strava activity (ADR-0010). Keyed by the
// stable Strava id rather than the local activity id, which the importer
// replaces on every re-import.
db.exec(STRAVA_DESCRIPTION_SCHEMA);

// Wahoo OAuth token storage
db.exec(`
  CREATE TABLE IF NOT EXISTS wahoo_tokens (
    user_id        TEXT PRIMARY KEY,
    access_token   TEXT NOT NULL,
    refresh_token  TEXT NOT NULL,
    expires_at     INTEGER NOT NULL,
    wahoo_user_id  INTEGER,
    scope          TEXT NOT NULL DEFAULT '',
    created_at     TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at     TEXT NOT NULL DEFAULT (datetime('now'))
  )
`);

// Google OAuth token storage for the training calendar. calendar_id / tz are
// denormalized here so calendar status only ever touches this table.
db.exec(`
  CREATE TABLE IF NOT EXISTS google_tokens (
    user_id        TEXT PRIMARY KEY,
    access_token   TEXT NOT NULL,
    refresh_token  TEXT NOT NULL,
    expires_at     INTEGER NOT NULL,
    scope          TEXT NOT NULL DEFAULT '',
    calendar_id    TEXT,
    tz             TEXT,
    created_at     TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at     TEXT NOT NULL DEFAULT (datetime('now'))
  )
`);

// IntervalsIcu connection: a personal API key (v1; OAuth is the later path) plus
// the opt-in 90-day activity backfill's progress.
db.exec(`
  CREATE TABLE IF NOT EXISTS intervals_icu_connections (
    user_id             TEXT PRIMARY KEY,
    api_key             TEXT NOT NULL,
    athlete_id          TEXT,
    athlete_name        TEXT,
    key_valid           INTEGER,
    backfill_status     TEXT NOT NULL DEFAULT 'idle',
    backfill_imported   INTEGER NOT NULL DEFAULT 0,
    backfill_failed     INTEGER NOT NULL DEFAULT 0,
    backfill_days       INTEGER,
    backfill_started_at TEXT,
    backfill_finished_at TEXT,
    backfill_error      TEXT,
    last_sync_at        TEXT,
    last_poll_error     TEXT,
    poll_failures       INTEGER NOT NULL DEFAULT 0,
    created_at          TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at          TEXT NOT NULL DEFAULT (datetime('now'))
  )
`);

// Last-write marks for plan events on targets without an event-metadata slot
// (IntervalsIcu has no extended properties). The mark records when we wrote a
// sync key; anything newer on the provider counts as an athlete edit. This is
// write metadata, never the plan itself (ADR-0002 still holds: no plan store).
db.exec(`
  CREATE TABLE IF NOT EXISTS plan_sync_marks (
    user_id    TEXT NOT NULL,
    target     TEXT NOT NULL,
    sync_key   TEXT NOT NULL,
    written_at INTEGER NOT NULL,
    PRIMARY KEY (user_id, target, sync_key)
  )
`);

// User settings
db.exec(`
  CREATE TABLE IF NOT EXISTS user_settings (
    user_id TEXT PRIMARY KEY,
    waxed_chain_reminders_enabled INTEGER NOT NULL DEFAULT 0,
    waxed_chain_reminder_km INTEGER NOT NULL DEFAULT 300,
    waxed_chain_ntfy_topic TEXT NOT NULL DEFAULT '',
    waxed_chain_accumulated_km REAL NOT NULL DEFAULT 0,
    waxed_chain_last_notified_at TEXT,
    coach_model TEXT NOT NULL DEFAULT 'moonshotai/kimi-k2.6',
    coach_verbosity TEXT NOT NULL DEFAULT 'concise',
    coach_instructions TEXT NOT NULL DEFAULT '',
    favorite_models TEXT NOT NULL DEFAULT '[]',
    ntfy_topic TEXT NOT NULL DEFAULT '',
    plan_refresh_enabled INTEGER NOT NULL DEFAULT 0,
    plan_refresh_week TEXT,
    plan_refresh_at TEXT,
    plan_refresh_status TEXT,
    plan_refresh_error TEXT,
    plan_refresh_attempts INTEGER NOT NULL DEFAULT 0,
    plan_refresh_attempt_week TEXT,
    strava_auto_description TEXT NOT NULL DEFAULT 'off'
  )
`);

// Migration: add coach_model to existing user_settings rows
try {
	db.exec(
		`ALTER TABLE user_settings ADD COLUMN coach_model TEXT NOT NULL DEFAULT 'moonshotai/kimi-k2.6'`,
	);
} catch {
	/* column already exists */
}

// Migration: add coach_verbosity to existing user_settings rows (ADR-0004).
// Existing athletes land on the Concise default, which is the point of the change.
try {
	db.exec(
		`ALTER TABLE user_settings ADD COLUMN coach_verbosity TEXT NOT NULL DEFAULT 'concise'`,
	);
} catch {
	/* column already exists */
}

// Migration: add the athlete's free-form coach instructions to existing rows.
// Empty by default: the coach only ever sees text the athlete chose to add.
try {
	db.exec(
		"ALTER TABLE user_settings ADD COLUMN coach_instructions TEXT NOT NULL DEFAULT ''",
	);
} catch {
	/* column already exists */
}

// Migration: add favorite_models to existing user_settings rows
try {
	db.exec(
		`ALTER TABLE user_settings ADD COLUMN favorite_models TEXT NOT NULL DEFAULT '[]'`,
	);
} catch {
	/* column already exists */
}

// Migration: add the shared notification topic. ntfy_topic supersedes the
// waxed-chain-scoped column so one topic serves every notification; the
// waxed-chain module seeds it from the legacy column on first read.
try {
	db.exec(
		"ALTER TABLE user_settings ADD COLUMN ntfy_topic TEXT NOT NULL DEFAULT ''",
	);
} catch {
	/* column already exists */
}
try {
	db.exec(
		"INSERT INTO user_settings (user_id, ntfy_topic) SELECT user_id, waxed_chain_ntfy_topic FROM user_settings WHERE waxed_chain_ntfy_topic != '' ON CONFLICT(user_id) DO UPDATE SET ntfy_topic = excluded.ntfy_topic WHERE user_settings.ntfy_topic = ''",
	);
} catch {
	/* legacy column may not exist on a fresh DB */
}

// Migration: add Weekly Plan refresh state to user_settings. The watermark
// (plan_refresh_week/at) makes Plan refresh idempotent; it records when a
// refresh happened, never what the plan contains (see ADR-0003).
try {
	db.exec(
		"ALTER TABLE user_settings ADD COLUMN plan_refresh_enabled INTEGER NOT NULL DEFAULT 0",
	);
} catch {
	/* column already exists */
}
addColumn("user_settings", "plan_refresh_week TEXT");
addColumn("user_settings", "plan_refresh_at TEXT");
addColumn("user_settings", "plan_refresh_status TEXT");
addColumn("user_settings", "plan_refresh_error TEXT");
// Retry accounting for the current due Plan week: attempts reset when the
// attempt week differs from the week being refreshed. Capped so a persistent
// failure notifies once instead of retrying every tick forever.
try {
	db.exec(
		"ALTER TABLE user_settings ADD COLUMN plan_refresh_attempts INTEGER NOT NULL DEFAULT 0",
	);
} catch {
	/* column already exists */
}
try {
	db.exec(
		"ALTER TABLE user_settings ADD COLUMN plan_refresh_attempt_week TEXT",
	);
} catch {
	/* column already exists */
}

// Migration: opt-in auto-publish mode for the managed Strava description block.
// Off by default: writing to an athlete's Strava account is never implicit.
try {
	db.exec(
		"ALTER TABLE user_settings ADD COLUMN strava_auto_description TEXT NOT NULL DEFAULT 'off'",
	);
} catch {
	/* column already exists */
}

// Migration: remember that the athlete has completed the one-time Coach setup.
// Coach threads are throwaway and expire after 24h, so their absence must not
// bring the setup screen back. Backfill athletes who still have a Coach thread.
addColumn("user_settings", "coach_onboarded INTEGER NOT NULL DEFAULT 0");
try {
	db.prepare(
		`UPDATE user_settings
		    SET coach_onboarded = 1
		  WHERE coach_onboarded = 0
		    AND user_id IN (
		      SELECT DISTINCT user_id FROM trainer_chats WHERE activity_id = ?
		    )`,
	).run(GENERAL_ACTIVITY_ID);
} catch {
	/* trainer_chats may not exist on very old databases */
}

// Migration: add analysis column to activities
// (nullable TEXT, stores markdown ride report)
addColumn("activities", "analysis TEXT");

// Migration: add analysis_tool_calls column to activities
// (nullable TEXT, stores JSON array of UIToolCall for the generated analysis)
addColumn("activities", "analysis_tool_calls TEXT");

// Migration: analysis lifecycle. The server owns the activity analysis end to
// end (queued on import, run with or without a client), so its progress has to
// outlive the request that asked for it. NULL on rows that predate the queue
// means "infer from analysis": a stored report is done, otherwise idle.
for (const column of ["analysis_status TEXT", "analysis_error TEXT"]) {
	addColumn("activities", `${column}`);
}
db.exec(
	"CREATE INDEX IF NOT EXISTS idx_activities_analysis_status ON activities(analysis_status)",
);

// Migration: add strava_activity_id to activities for duplicate prevention
addColumn("activities", "strava_activity_id TEXT");
db.exec(`
  CREATE UNIQUE INDEX IF NOT EXISTS idx_activities_strava_id
    ON activities(user_id, strava_activity_id)
    WHERE strava_activity_id IS NOT NULL
`);

// Migration: add wahoo_activity_id to activities for duplicate prevention
addColumn("activities", "wahoo_activity_id TEXT");
db.exec(`
  CREATE UNIQUE INDEX IF NOT EXISTS idx_activities_wahoo_id
    ON activities(user_id, wahoo_activity_id)
    WHERE wahoo_activity_id IS NOT NULL
`);

// Migration: add intervals_icu_activity_id to activities for duplicate
// prevention when rides are imported from IntervalsIcu.
addColumn("activities", "intervals_icu_activity_id TEXT");
db.exec(`
  CREATE UNIQUE INDEX IF NOT EXISTS idx_activities_intervals_icu_id
    ON activities(user_id, intervals_icu_activity_id)
    WHERE intervals_icu_activity_id IS NOT NULL
`);

// Migration: IntervalsIcu poll/backfill bookkeeping on older databases (the
// create-table above carries them for new ones).
for (const column of [
	"last_sync_at TEXT",
	"last_poll_error TEXT",
	"poll_failures INTEGER NOT NULL DEFAULT 0",
	"backfill_days INTEGER",
]) {
	addColumn("intervals_icu_connections", `${column}`);
}

// Migration: the training timezone is a property of the athlete, not of one
// plan target (ADR-0005). Google's captured tz remains the fallback for rows
// written before this column existed.
addColumn("user_settings", "training_timezone TEXT");
try {
	db.exec(
		"UPDATE user_settings SET training_timezone = (SELECT tz FROM google_tokens g WHERE g.user_id = user_settings.user_id) WHERE training_timezone IS NULL",
	);
} catch {
	/* google_tokens may not exist yet on a very old database */
}

// Migration: add webhook_enabled to wahoo_tokens so the UI can show the
// current webhook registration state without a live Wahoo API call (the
// GET /v1/user response does not include webhook_* fields).
try {
	db.exec(
		"ALTER TABLE wahoo_tokens ADD COLUMN webhook_enabled INTEGER NOT NULL DEFAULT 0",
	);
} catch {
	/* column already exists */
}

// Migration: add ow_user_id to user_settings
addColumn("user_settings", "ow_user_id TEXT");

// Migration: add Health Auto Export settings to user_settings
addColumn("user_settings", "hae_api_token TEXT");
try {
	db.exec(
		"ALTER TABLE user_settings ADD COLUMN health_source TEXT NOT NULL DEFAULT 'openwearables'",
	);
} catch {
	/* column already exists */
}
addColumn("user_settings", "hae_last_sync_at TEXT");
addColumn("user_settings", "ow_last_sync_at TEXT");

// Migration: add athlete profile columns to user_settings
addColumn("user_settings", "athlete_ftp INTEGER");
addColumn("user_settings", "athlete_max_hr INTEGER");
addColumn("user_settings", "athlete_goal_event_date TEXT");
addColumn("user_settings", "athlete_goal_event_name TEXT");
addColumn("user_settings", "athlete_goal_description TEXT");
addColumn("user_settings", "athlete_weekly_hours REAL");
try {
	db.exec(
		"ALTER TABLE user_settings ADD COLUMN athlete_focus_areas TEXT NOT NULL DEFAULT '[]'",
	);
} catch {
	/* column already exists */
}
addColumn("user_settings", "athlete_location TEXT");

// Health Auto Export historical data table
db.exec(`
  CREATE TABLE IF NOT EXISTS hae_health_history (
    user_id TEXT NOT NULL,
    date TEXT NOT NULL,
    data TEXT NOT NULL,
    updated_at TEXT NOT NULL DEFAULT (datetime('now')),
    PRIMARY KEY (user_id, date)
  )
`);
db.exec(
	"CREATE INDEX IF NOT EXISTS idx_hae_health_user_date ON hae_health_history(user_id, date)",
);

// Shared per-source daily health-snapshot history. Existing HAE rows are
// migrated in with source = 'health_auto_export'; OpenWearables polls write
// their own snapshots under source = 'openwearables'.
db.exec(`
  CREATE TABLE IF NOT EXISTS health_daily_history (
    user_id TEXT NOT NULL,
    source TEXT NOT NULL,
    date TEXT NOT NULL,
    data TEXT NOT NULL,
    updated_at TEXT NOT NULL DEFAULT (datetime('now')),
    PRIMARY KEY (user_id, source, date)
  )
`);
db.exec(
	"CREATE INDEX IF NOT EXISTS idx_health_daily_user_source_date ON health_daily_history(user_id, source, date)",
);
try {
	db.exec(`
    INSERT INTO health_daily_history (user_id, source, date, data, updated_at)
    SELECT user_id, 'health_auto_export', date, data, updated_at
    FROM hae_health_history
    WHERE true
    ON CONFLICT(user_id, source, date) DO NOTHING
  `);
} catch {
	/* migration already applied */
}

// Athlete zone overrides — per-user custom zone boundaries that replace the
// derived (FTP / max HR) defaults. Stored as JSON arrays of ZoneRange
// aligned by index to POWER_ZONE_BANDS / HR_ZONE_BANDS. NULL = use derived.
db.exec(`
  CREATE TABLE IF NOT EXISTS athlete_zones (
    user_id                  TEXT PRIMARY KEY,
    power_zones_override     TEXT,
    hr_zones_override        TEXT,
    updated_at               TEXT NOT NULL DEFAULT (datetime('now'))
  )
`);

// Profile changelog — append-only audit of athlete profile and zone changes.
// One row per logical update event (e.g. one update_profile tool call).
// `changes` is a JSON diff keyed by field name with {old,new} entries.
db.exec(`
  CREATE TABLE IF NOT EXISTS profile_changes (
    id          TEXT PRIMARY KEY,
    user_id     TEXT NOT NULL,
    source      TEXT NOT NULL,
    changes     TEXT NOT NULL,
    created_at  TEXT NOT NULL DEFAULT (datetime('now'))
  )
`);
db.exec(
	"CREATE INDEX IF NOT EXISTS idx_profile_changes_user_created ON profile_changes(user_id, created_at DESC, id)",
);

// Training state (ADR-0009): per-athlete notes the coach carries between
// throwaway chat threads — constraints, feedback and one narrative per Plan
// week. Notes stay in the store after their until-date; only the prompt drops
// them.
db.exec(`
  CREATE TABLE IF NOT EXISTS training_notes (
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
  )
`);
db.exec(
	"CREATE INDEX IF NOT EXISTS idx_training_notes_user_type_date ON training_notes(user_id, type, written_date DESC)",
);
db.exec(`
  CREATE UNIQUE INDEX IF NOT EXISTS idx_training_notes_narrative_week
    ON training_notes(user_id, week_key)
    WHERE type = 'narrative' AND week_key IS NOT NULL
`);

// Refresh log (ADR-0009): one entry per Plan week holding the Plan refresh's
// summary and Plan sync tool card. The refresh writes no chat thread.
db.exec(`
  CREATE TABLE IF NOT EXISTS plan_refresh_log (
    id         TEXT PRIMARY KEY,
    user_id    TEXT NOT NULL,
    week_key   TEXT NOT NULL,
    week_start TEXT,
    summary    TEXT NOT NULL,
    tool_calls TEXT NOT NULL DEFAULT '[]',
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE(user_id, week_key)
  )
`);
db.exec(
	"CREATE INDEX IF NOT EXISTS idx_plan_refresh_log_user_week ON plan_refresh_log(user_id, week_key DESC)",
);

// Proactive coach: durable trigger queue + stored check-ins.
db.exec(PROACTIVE_SCHEMA);

// Proactive coach settings columns on user_settings.
addColumn("user_settings", "proactive_enabled INTEGER NOT NULL DEFAULT 0");
try {
	db.exec(
		`ALTER TABLE user_settings ADD COLUMN proactive_kinds TEXT NOT NULL DEFAULT '{"rideDebrief":true,"readiness":true,"missedWorkout":true}'`,
	);
} catch {
	/* column already exists */
}
addColumn("user_settings", "proactive_push INTEGER NOT NULL DEFAULT 1");
addColumn(
	"user_settings",
	"proactive_quiet_start TEXT NOT NULL DEFAULT '22:00'",
);
addColumn("user_settings", "proactive_quiet_end TEXT NOT NULL DEFAULT '07:00'");
addColumn(
	"user_settings",
	"proactive_max_pushes_per_day INTEGER NOT NULL DEFAULT 2",
);
addColumn("user_settings", "proactive_missed_check_date TEXT");
addColumn("user_settings", "proactive_processed_date TEXT");
addColumn(
	"user_settings",
	"proactive_processed_count INTEGER NOT NULL DEFAULT 0",
);

// Stable ride reference (ADR-0010 / proactive coach): identity across
// re-imports and source-id stamping, persisted on the row and preserved on
// updates. Backfill legacy rows from their source columns or first record.
addColumn("activities", "ride_ref TEXT");
try {
	const legacyRows = db
		.prepare(
			`SELECT id, summary, records, strava_activity_id, wahoo_activity_id,
			        intervals_icu_activity_id
			   FROM activities WHERE ride_ref IS NULL`,
		)
		.all() as Array<{
		id: string;
		summary: string;
		records: string;
		strava_activity_id: string | null;
		wahoo_activity_id: string | null;
		intervals_icu_activity_id: string | null;
	}>;
	if (legacyRows.length > 0) {
		const updateRideRef = db.prepare(
			"UPDATE activities SET ride_ref = ? WHERE id = ?",
		);
		db.transaction(() => {
			for (const row of legacyRows) {
				try {
					const records = JSON.parse(row.records) as Array<{
						timestamp: string;
					}>;
					const summary = JSON.parse(row.summary) as {
						date: string;
						totalTimerTime: number;
					};
					const source = row.strava_activity_id
						? "strava"
						: row.wahoo_activity_id
							? "wahoo"
							: row.intervals_icu_activity_id
								? "intervals-icu"
								: "fit-upload";
					const sourceId =
						row.strava_activity_id ??
						row.wahoo_activity_id ??
						row.intervals_icu_activity_id ??
						row.id;
					updateRideRef.run(
						computeRideReference({
							source,
							sourceId,
							records,
							summary,
						}),
						row.id,
					);
				} catch {
					/* skip malformed legacy row */
				}
			}
		})();
	}
} catch {
	/* activities may not exist on a very old database */
}
db.exec(
	"CREATE INDEX IF NOT EXISTS idx_activities_user_ride_ref ON activities(user_id, ride_ref)",
);

export { db };
