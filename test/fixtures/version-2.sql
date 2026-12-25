-- A database of version 2, written by the build of commit f7ad654. All data is invented.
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
INSERT INTO "claims" VALUES('HARB-1',1,'f8d951fad2d103f09ce549c09f6662fadd0f958a1398cc5a77b655ae34680bba',1,'2027-01-04T09:01:00.000Z','2027-01-04T09:03:00.000Z','2027-01-04T09:03:00.000Z','moved');
INSERT INTO "claims" VALUES('HARB-2',1,'468b7160514e4f1ea1fb9abf1b6ffa5e89e55c1533344554767d2d1a4da81d63',1,'2027-01-04T09:04:00.000Z','2027-01-04T09:05:00.000Z','2027-01-04T09:05:00.000Z','moved');
INSERT INTO "claims" VALUES('HARB-3',1,'bafd360d65b4ed96102ba2e643d49bdf742c4a17d1c12b8c8326f91df57b3962',1,'2027-01-04T09:07:00.000Z',NULL,'2027-01-04T09:09:00.000Z',NULL);
INSERT INTO "claims" VALUES('HARB-4',1,'55d136bd8ece759a44d820477a6c356dae944f945f46700e5cfe2200f03b4f6b',1,'2027-01-04T09:10:00.000Z',NULL,'2027-01-04T09:14:00.000Z',NULL);
CREATE TABLE handovers (
    task TEXT PRIMARY KEY REFERENCES tasks (id),
    summary TEXT NOT NULL,
    how_to_check TEXT NOT NULL,
    key INTEGER NOT NULL REFERENCES keys (number),
    claim INTEGER NOT NULL,
    at TEXT NOT NULL
  ) STRICT;
INSERT INTO "handovers" VALUES('HARB-1','Handed over works.','Open it.',1,1,'2027-01-04T09:03:00.000Z');
INSERT INTO "handovers" VALUES('HARB-2','Completed works.','Open it.',1,1,'2027-01-04T09:05:00.000Z');
CREATE TABLE keys (
    number INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL UNIQUE COLLATE NOCASE,
    key_hash TEXT NOT NULL UNIQUE,
    created_at TEXT NOT NULL,
    revoked_at TEXT
  ) STRICT;
INSERT INTO "keys" VALUES(1,'Claude','bb26de11127d02980e614aad055df80eeab350082175d5d90c7a1e55de87199d','2027-01-04T09:00:00.000Z',NULL);
INSERT INTO "keys" VALUES(2,'Codex','6b3ef7e5f27418b9990fa0173cf01e88700e9f346b7ad766609abbdd3d272c59','2027-01-04T09:00:00.000Z',NULL);
CREATE TABLE login_failures (at TEXT NOT NULL) STRICT;
CREATE TABLE moves (
    row INTEGER PRIMARY KEY AUTOINCREMENT,
    task TEXT NOT NULL REFERENCES tasks (id),
    category TEXT NOT NULL,
    actor TEXT NOT NULL,
    key INTEGER REFERENCES keys (number),
    claim INTEGER,
    at TEXT NOT NULL
  ) STRICT;
INSERT INTO "moves" VALUES(1,'HARB-1','ready','owner',NULL,NULL,'2027-01-04T09:00:00.000Z');
INSERT INTO "moves" VALUES(2,'HARB-1','active','agent',1,1,'2027-01-04T09:01:00.000Z');
INSERT INTO "moves" VALUES(3,'HARB-1','review','agent',1,1,'2027-01-04T09:02:00.000Z');
INSERT INTO "moves" VALUES(4,'HARB-1','active','system',NULL,NULL,'2027-01-04T09:02:00.000Z');
INSERT INTO "moves" VALUES(5,'HARB-1','review','agent',1,1,'2027-01-04T09:03:00.000Z');
INSERT INTO "moves" VALUES(6,'HARB-1','done','agent',1,1,'2027-01-04T09:03:00.000Z');
INSERT INTO "moves" VALUES(7,'HARB-2','ready','owner',NULL,NULL,'2027-01-04T09:03:00.000Z');
INSERT INTO "moves" VALUES(8,'HARB-2','active','agent',1,1,'2027-01-04T09:04:00.000Z');
INSERT INTO "moves" VALUES(9,'HARB-2','review','agent',1,1,'2027-01-04T09:05:00.000Z');
INSERT INTO "moves" VALUES(10,'HARB-2','done','agent',1,1,'2027-01-04T09:05:00.000Z');
INSERT INTO "moves" VALUES(11,'HARB-2','completed','owner',NULL,NULL,'2027-01-04T09:06:00.000Z');
INSERT INTO "moves" VALUES(12,'HARB-3','ready','owner',NULL,NULL,'2027-01-04T09:06:00.000Z');
INSERT INTO "moves" VALUES(13,'HARB-3','active','agent',1,1,'2027-01-04T09:07:00.000Z');
INSERT INTO "moves" VALUES(14,'HARB-3','review','agent',1,1,'2027-01-04T09:08:00.000Z');
INSERT INTO "moves" VALUES(15,'HARB-3','active','system',NULL,NULL,'2027-01-04T09:08:00.000Z');
INSERT INTO "moves" VALUES(16,'HARB-3','review','agent',1,1,'2027-01-04T09:09:00.000Z');
INSERT INTO "moves" VALUES(17,'HARB-3','active','system',NULL,NULL,'2027-01-04T09:09:00.000Z');
INSERT INTO "moves" VALUES(18,'HARB-4','ready','owner',NULL,NULL,'2027-01-04T09:09:00.000Z');
INSERT INTO "moves" VALUES(19,'HARB-4','active','agent',1,1,'2027-01-04T09:10:00.000Z');
INSERT INTO "moves" VALUES(20,'HARB-4','review','agent',1,1,'2027-01-04T09:11:00.000Z');
INSERT INTO "moves" VALUES(21,'HARB-4','active','system',NULL,NULL,'2027-01-04T09:11:00.000Z');
INSERT INTO "moves" VALUES(22,'HARB-4','review','agent',1,1,'2027-01-04T09:12:00.000Z');
INSERT INTO "moves" VALUES(23,'HARB-4','active','system',NULL,NULL,'2027-01-04T09:12:00.000Z');
INSERT INTO "moves" VALUES(24,'HARB-4','review','agent',1,1,'2027-01-04T09:13:00.000Z');
INSERT INTO "moves" VALUES(25,'HARB-4','active','system',NULL,NULL,'2027-01-04T09:14:00.000Z');
CREATE TABLE notes (
    row INTEGER PRIMARY KEY AUTOINCREMENT,
    task TEXT NOT NULL REFERENCES tasks (id),
    kind TEXT NOT NULL,
    text TEXT NOT NULL,
    key INTEGER NOT NULL REFERENCES keys (number),
    claim INTEGER NOT NULL,
    at TEXT NOT NULL
  ) STRICT;
CREATE TABLE projects (
    key TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    last_number INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL
  ) STRICT;
INSERT INTO "projects" VALUES('HARB','Harbor',4,'2027-01-04T09:00:00.000Z');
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
INSERT INTO "reviews" VALUES('HARB-1',1,'A reviewer','request_changes','["Finding 1"]',2,'2027-01-04T09:02:00.000Z');
INSERT INTO "reviews" VALUES('HARB-1',2,'A reviewer','approve','[]',2,'2027-01-04T09:03:00.000Z');
INSERT INTO "reviews" VALUES('HARB-2',1,'A reviewer','approve','[]',2,'2027-01-04T09:05:00.000Z');
INSERT INTO "reviews" VALUES('HARB-3',1,'A reviewer','request_changes','["Finding 1"]',2,'2027-01-04T09:08:00.000Z');
INSERT INTO "reviews" VALUES('HARB-3',2,'A reviewer','request_changes','["Finding 2"]',2,'2027-01-04T09:09:00.000Z');
INSERT INTO "reviews" VALUES('HARB-4',1,'A reviewer','request_changes','["Finding 1"]',2,'2027-01-04T09:11:00.000Z');
INSERT INTO "reviews" VALUES('HARB-4',2,'A reviewer','request_changes','["Finding 2"]',2,'2027-01-04T09:12:00.000Z');
INSERT INTO "reviews" VALUES('HARB-4',3,'A reviewer','approve','[]',2,'2027-01-04T09:13:00.000Z');
INSERT INTO "reviews" VALUES('HARB-4',4,'A reviewer','request_changes','["Finding 4"]',2,'2027-01-04T09:14:00.000Z');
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
INSERT INTO "submissions" VALUES('HARB-1',1,'r1','',1,1,'2027-01-04T09:02:00.000Z');
INSERT INTO "submissions" VALUES('HARB-1',2,'r2','',1,1,'2027-01-04T09:03:00.000Z');
INSERT INTO "submissions" VALUES('HARB-2',1,'r1','',1,1,'2027-01-04T09:05:00.000Z');
INSERT INTO "submissions" VALUES('HARB-3',1,'r1','',1,1,'2027-01-04T09:08:00.000Z');
INSERT INTO "submissions" VALUES('HARB-3',2,'r2','',1,1,'2027-01-04T09:09:00.000Z');
INSERT INTO "submissions" VALUES('HARB-4',1,'r1','',1,1,'2027-01-04T09:11:00.000Z');
INSERT INTO "submissions" VALUES('HARB-4',2,'r2','',1,1,'2027-01-04T09:12:00.000Z');
INSERT INTO "submissions" VALUES('HARB-4',3,'r3','',1,1,'2027-01-04T09:13:00.000Z');
INSERT INTO "submissions" VALUES('HARB-4',4,'r4','',1,1,'2027-01-04T09:14:00.000Z');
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
  , priority TEXT NOT NULL DEFAULT 'normal', due TEXT) STRICT;
INSERT INTO "tasks" VALUES(1,'HARB-1','HARB','Handed over','Text','done','2027-01-04T09:03:00.000Z','2027-01-04T09:00:00.000Z','owner',NULL,'normal',NULL);
INSERT INTO "tasks" VALUES(2,'HARB-2','HARB','Completed','Text','completed','2027-01-04T09:06:00.000Z','2027-01-04T09:03:00.000Z','owner',NULL,'normal',NULL);
INSERT INTO "tasks" VALUES(3,'HARB-3','HARB','Failed twice','Text','active','2027-01-04T09:09:00.000Z','2027-01-04T09:06:00.000Z','owner',NULL,'normal',NULL);
INSERT INTO "tasks" VALUES(4,'HARB-4','HARB','Failed after an approval','Text','active','2027-01-04T09:14:00.000Z','2027-01-04T09:09:00.000Z','owner',NULL,'normal',NULL);
CREATE INDEX tasks_by_category ON tasks (category, created_at, row);
CREATE INDEX tasks_by_project ON tasks (project);
CREATE UNIQUE INDEX one_claim ON claims (task) WHERE ended_at IS NULL;
CREATE INDEX moves_by_task ON moves (task, row);
CREATE INDEX notes_by_task ON notes (task, row);
DELETE FROM "sqlite_sequence";
INSERT INTO "sqlite_sequence" VALUES('keys',2);
INSERT INTO "sqlite_sequence" VALUES('tasks',4);
INSERT INTO "sqlite_sequence" VALUES('moves',25);
COMMIT;
PRAGMA user_version = 2;
