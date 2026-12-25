import Database from 'better-sqlite3';

export type Db = Database.Database;

/** Each entry updates the database by one version. Never change an entry that was released. */
const MIGRATIONS = [
  `
  CREATE TABLE settings (name TEXT PRIMARY KEY, value TEXT NOT NULL) STRICT;
  CREATE TABLE login_failures (at TEXT NOT NULL) STRICT;
  CREATE TABLE sessions (
    token_hash TEXT PRIMARY KEY,
    origin TEXT NOT NULL,
    used_at TEXT NOT NULL
  ) STRICT;

  CREATE TABLE keys (
    number INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL UNIQUE COLLATE NOCASE,
    key_hash TEXT NOT NULL UNIQUE,
    created_at TEXT NOT NULL,
    revoked_at TEXT
  ) STRICT;

  CREATE TABLE projects (
    key TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    last_number INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL
  ) STRICT;

  -- In each table, an actor is a kind and, for an agent, the number of its key.
  CREATE TABLE tasks (
    row INTEGER PRIMARY KEY AUTOINCREMENT,
    id TEXT NOT NULL UNIQUE,
    project TEXT NOT NULL REFERENCES projects (key),
    title TEXT NOT NULL,
    description TEXT NOT NULL,
    category TEXT NOT NULL,
    since TEXT NOT NULL,
    created_at TEXT NOT NULL,
    actor TEXT NOT NULL,
    key INTEGER REFERENCES keys (number)
  ) STRICT;
  CREATE INDEX tasks_by_category ON tasks (category, created_at, row);
  CREATE INDEX tasks_by_project ON tasks (project);

  CREATE TABLE claims (
    task TEXT NOT NULL REFERENCES tasks (id),
    number INTEGER NOT NULL,
    secret_hash TEXT NOT NULL UNIQUE,
    key INTEGER NOT NULL REFERENCES keys (number),
    started_at TEXT NOT NULL,
    ended_at TEXT,
    PRIMARY KEY (task, number)
  ) STRICT;
  CREATE UNIQUE INDEX one_claim ON claims (task) WHERE ended_at IS NULL;

  CREATE TABLE submissions (
    task TEXT NOT NULL REFERENCES tasks (id),
    number INTEGER NOT NULL,
    revision TEXT NOT NULL,
    note TEXT NOT NULL,
    key INTEGER NOT NULL REFERENCES keys (number),
    claim INTEGER NOT NULL,
    at TEXT NOT NULL,
    PRIMARY KEY (task, number)
  ) STRICT;

  CREATE TABLE reviews (
    task TEXT NOT NULL,
    submission INTEGER NOT NULL,
    reviewer TEXT NOT NULL,
    outcome TEXT NOT NULL,
    findings TEXT NOT NULL,
    key INTEGER NOT NULL REFERENCES keys (number),
    at TEXT NOT NULL,
    PRIMARY KEY (task, submission),
    FOREIGN KEY (task, submission) REFERENCES submissions (task, number)
  ) STRICT;

  CREATE TABLE handovers (
    task TEXT PRIMARY KEY REFERENCES tasks (id),
    summary TEXT NOT NULL,
    how_to_check TEXT NOT NULL,
    key INTEGER NOT NULL REFERENCES keys (number),
    claim INTEGER NOT NULL,
    at TEXT NOT NULL
  ) STRICT;

  CREATE TABLE moves (
    row INTEGER PRIMARY KEY AUTOINCREMENT,
    task TEXT NOT NULL REFERENCES tasks (id),
    category TEXT NOT NULL,
    actor TEXT NOT NULL,
    key INTEGER REFERENCES keys (number),
    claim INTEGER,
    at TEXT NOT NULL
  ) STRICT;
  CREATE INDEX moves_by_task ON moves (task, row);
  `,
  `
  ALTER TABLE tasks ADD COLUMN priority TEXT NOT NULL DEFAULT 'normal';
  ALTER TABLE tasks ADD COLUMN due TEXT;

  -- The last activity of a claim (SPEC.md, R-021), and why it ended.
  ALTER TABLE claims ADD COLUMN active_at TEXT NOT NULL DEFAULT '';
  ALTER TABLE claims ADD COLUMN end_reason TEXT;
  UPDATE claims SET active_at = max(
    started_at,
    coalesce((SELECT max(submissions.at) FROM submissions
      WHERE submissions.task = claims.task AND claim = claims.number), ''),
    coalesce((SELECT max(reviews.at) FROM reviews
      JOIN submissions ON submissions.task = reviews.task AND submissions.number = submission
      WHERE reviews.task = claims.task AND claim = claims.number), '')
  );

  -- What an agent leaves for the next one. The last note of a claim can be its release.
  CREATE TABLE notes (
    row INTEGER PRIMARY KEY AUTOINCREMENT,
    task TEXT NOT NULL REFERENCES tasks (id),
    kind TEXT NOT NULL,
    text TEXT NOT NULL,
    key INTEGER NOT NULL REFERENCES keys (number),
    claim INTEGER NOT NULL,
    at TEXT NOT NULL
  ) STRICT;
  CREATE INDEX notes_by_task ON notes (task, row);
  `,
];

export function openDatabase(path: string): Db {
  const db = new Database(path);
  db.pragma('journal_mode = WAL');
  // A confirmed change must survive a crash of the machine (SPEC.md, R-060).
  db.pragma('synchronous = FULL');
  db.pragma('foreign_keys = ON');
  db.pragma('busy_timeout = 5000');
  db.transaction(() => {
    const version = db.pragma('user_version', { simple: true }) as number;
    if (version > MIGRATIONS.length) {
      throw new Error('The database is from a newer version of Docket.');
    }
    for (const migration of MIGRATIONS.slice(version)) {
      db.exec(migration);
    }
    db.pragma(`user_version = ${MIGRATIONS.length}`);
  }).immediate();
  return db;
}
