-- A database of version 3, written by the build of commit e075930. All data is invented.
BEGIN TRANSACTION;
CREATE TABLE claims (
    task TEXT NOT NULL REFERENCES tasks (id),
    number INTEGER NOT NULL,
    secret_hash TEXT NOT NULL UNIQUE,
    key INTEGER NOT NULL REFERENCES keys (number),
    started_at TEXT NOT NULL,
    ended_at TEXT, active_at TEXT NOT NULL DEFAULT '', end_reason TEXT,
    PRIMARY KEY (task, number)
  ) STRICT;
INSERT INTO "claims" VALUES('HARB-1',1,'3dc9f386e3058c58716af5aafdce2cb9e9c121b4bcff0388636a1619e0545af0',1,'2027-01-04T09:01:00.000Z','2027-01-04T09:02:00.000Z','2027-01-04T09:02:00.000Z','moved');
INSERT INTO "claims" VALUES('HARB-1',2,'6295e69e2b1c3d929bfe7c7ef8ad3fbf07d2c85e605e40588dca3cd9aa8db785',1,'2027-01-04T09:04:00.000Z','2027-01-04T09:05:00.000Z','2027-01-04T09:05:00.000Z','moved');
INSERT INTO "claims" VALUES('HARB-2',1,'f9d26ca66c757da714357915394f28cda6eb92655ea5af2e295945f6f78eacb2',1,'2027-01-04T09:06:00.000Z','2027-01-04T09:06:00.000Z','2027-01-04T09:06:00.000Z','asked');
CREATE TABLE handovers (
    task TEXT NOT NULL,
    submission INTEGER NOT NULL,
    summary TEXT NOT NULL,
    how_to_check TEXT NOT NULL,
    key INTEGER NOT NULL REFERENCES keys (number),
    claim INTEGER NOT NULL,
    at TEXT NOT NULL,
    PRIMARY KEY (task, submission),
    FOREIGN KEY (task, submission) REFERENCES submissions (task, number)
  ) STRICT;
INSERT INTO "handovers" VALUES('HARB-1',1,'It works.','Open it.',1,1,'2027-01-04T09:02:00.000Z');
INSERT INTO "handovers" VALUES('HARB-1',2,'It works.','Open it.',1,2,'2027-01-04T09:05:00.000Z');
CREATE TABLE keys (
    number INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL UNIQUE COLLATE NOCASE,
    key_hash TEXT NOT NULL UNIQUE,
    created_at TEXT NOT NULL,
    revoked_at TEXT
  ) STRICT;
INSERT INTO "keys" VALUES(1,'Claude','678a41dbbe6941db6dcc1e958ce1eeda4f088740802e68bc4d2cb1b59f329a6c','2027-01-04T09:00:00.000Z',NULL);
INSERT INTO "keys" VALUES(2,'Codex','38c0aae5267272ca05ada578fcc4a77edbbf7bd5c3c8be52c6afa1e383de26a1','2027-01-04T09:00:00.000Z',NULL);
CREATE TABLE login_failures (at TEXT NOT NULL) STRICT;
CREATE TABLE moves (
    row INTEGER PRIMARY KEY AUTOINCREMENT,
    task TEXT NOT NULL REFERENCES tasks (id),
    category TEXT NOT NULL,
    actor TEXT NOT NULL,
    key INTEGER REFERENCES keys (number),
    claim INTEGER,
    at TEXT NOT NULL
  , note TEXT NOT NULL DEFAULT '', submission INTEGER) STRICT;
INSERT INTO "moves" VALUES(1,'HARB-1','ready','owner',NULL,NULL,'2027-01-04T09:00:00.000Z','',NULL);
INSERT INTO "moves" VALUES(2,'HARB-1','active','agent',1,1,'2027-01-04T09:01:00.000Z','',NULL);
INSERT INTO "moves" VALUES(3,'HARB-1','review','agent',1,1,'2027-01-04T09:01:00.000Z','',NULL);
INSERT INTO "moves" VALUES(4,'HARB-1','done','agent',1,1,'2027-01-04T09:02:00.000Z','',NULL);
INSERT INTO "moves" VALUES(5,'HARB-1','ready','owner',NULL,NULL,'2027-01-04T09:03:00.000Z','Once more',NULL);
INSERT INTO "moves" VALUES(6,'HARB-1','active','agent',1,2,'2027-01-04T09:04:00.000Z','',NULL);
INSERT INTO "moves" VALUES(7,'HARB-1','review','agent',1,2,'2027-01-04T09:04:00.000Z','',NULL);
INSERT INTO "moves" VALUES(8,'HARB-1','done','agent',1,2,'2027-01-04T09:05:00.000Z','',NULL);
INSERT INTO "moves" VALUES(9,'HARB-2','ready','owner',NULL,NULL,'2027-01-04T09:06:00.000Z','',NULL);
INSERT INTO "moves" VALUES(10,'HARB-2','active','agent',1,1,'2027-01-04T09:06:00.000Z','',NULL);
INSERT INTO "moves" VALUES(11,'HARB-2','ready','agent',1,1,'2027-01-04T09:06:00.000Z','',NULL);
INSERT INTO "moves" VALUES(12,'HARB-3','ready','owner',NULL,NULL,'2027-01-04T09:06:00.000Z','',NULL);
INSERT INTO "moves" VALUES(13,'HARB-4','backlog','agent',2,NULL,'2027-01-04T09:06:00.000Z','',NULL);
INSERT INTO "moves" VALUES(14,'HARB-4','cancelled','agent',2,NULL,'2027-01-04T09:06:00.000Z','No use',NULL);
CREATE TABLE notes (
    row INTEGER PRIMARY KEY AUTOINCREMENT,
    task TEXT NOT NULL REFERENCES tasks (id),
    kind TEXT NOT NULL,
    text TEXT NOT NULL,
    key INTEGER NOT NULL REFERENCES keys (number),
    claim INTEGER NOT NULL,
    at TEXT NOT NULL
  ) STRICT;
INSERT INTO "notes" VALUES(1,'HARB-1','progress','Note 1',1,1,'2027-01-04T09:01:00.000Z');
INSERT INTO "notes" VALUES(2,'HARB-1','progress','Note 2',1,2,'2027-01-04T09:04:00.000Z');
CREATE TABLE projects (
    key TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    last_number INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL
  ) STRICT;
INSERT INTO "projects" VALUES('HARB','Harbor',4,'2027-01-04T09:00:00.000Z');
CREATE TABLE questions (
    row INTEGER PRIMARY KEY AUTOINCREMENT,
    task TEXT NOT NULL REFERENCES tasks (id),
    number INTEGER NOT NULL,
    text TEXT NOT NULL,
    options TEXT NOT NULL,
    actor TEXT NOT NULL,
    key INTEGER REFERENCES keys (number),
    claim INTEGER,
    at TEXT NOT NULL,
    ended_at TEXT,
    answer TEXT,
    -- The last move before the end. It gives the order when the times do not.
    last_move INTEGER,
    notification TEXT NOT NULL DEFAULT 'waiting',
    attempts INTEGER NOT NULL DEFAULT 0,
    UNIQUE (task, number)
  ) STRICT;
INSERT INTO "questions" VALUES(1,'HARB-2',1,'Which one?','["A","B"]','agent',1,1,'2027-01-04T09:06:00.000Z',NULL,NULL,NULL,'off',0);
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
INSERT INTO "reviews" VALUES('HARB-1',1,'R','approve','[]',2,'2027-01-04T09:02:00.000Z');
INSERT INTO "reviews" VALUES('HARB-1',2,'R','approve','[]',2,'2027-01-04T09:05:00.000Z');
CREATE TABLE sessions (
    token_hash TEXT PRIMARY KEY,
    origin TEXT NOT NULL,
    used_at TEXT NOT NULL
  ) STRICT;
CREATE TABLE settings (name TEXT PRIMARY KEY, value TEXT NOT NULL) STRICT;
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
INSERT INTO "submissions" VALUES('HARB-1',1,'r1','',1,1,'2027-01-04T09:01:00.000Z');
INSERT INTO "submissions" VALUES('HARB-1',2,'r1','',1,2,'2027-01-04T09:04:00.000Z');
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
  , priority TEXT NOT NULL DEFAULT 'normal', due TEXT, returned INTEGER NOT NULL DEFAULT 0, failed_reviews INTEGER NOT NULL DEFAULT 0) STRICT;
INSERT INTO "tasks" VALUES(1,'HARB-1','HARB','Handed over twice','Text','done','2027-01-04T09:05:00.000Z','2027-01-04T09:00:00.000Z','owner',NULL,'high','2027-01-31',0,0);
INSERT INTO "tasks" VALUES(2,'HARB-2','HARB','Asked','Text','ready','2027-01-04T09:06:00.000Z','2027-01-04T09:06:00.000Z','owner',NULL,'normal',NULL,0,0);
INSERT INTO "tasks" VALUES(3,'HARB-3','HARB','Is Ready','Text','ready','2027-01-04T09:06:00.000Z','2027-01-04T09:06:00.000Z','owner',NULL,'normal',NULL,0,0);
INSERT INTO "tasks" VALUES(4,'HARB-4','HARB','Cancelled','','cancelled','2027-01-04T09:06:00.000Z','2027-01-04T09:06:00.000Z','agent',2,'normal',NULL,0,0);
CREATE INDEX tasks_by_category ON tasks (category, created_at, row);
CREATE INDEX tasks_by_project ON tasks (project);
CREATE UNIQUE INDEX one_claim ON claims (task) WHERE ended_at IS NULL;
CREATE INDEX moves_by_task ON moves (task, row);
CREATE INDEX notes_by_task ON notes (task, row);
CREATE UNIQUE INDEX one_question ON questions (task) WHERE ended_at IS NULL;
DELETE FROM "sqlite_sequence";
INSERT INTO "sqlite_sequence" VALUES('keys',2);
INSERT INTO "sqlite_sequence" VALUES('tasks',4);
INSERT INTO "sqlite_sequence" VALUES('moves',14);
INSERT INTO "sqlite_sequence" VALUES('notes',2);
INSERT INTO "sqlite_sequence" VALUES('questions',1);
COMMIT;
PRAGMA user_version = 3;
