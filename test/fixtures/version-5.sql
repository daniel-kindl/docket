-- A database of version 5, written by the build of commit f9890b1. All data is invented.
BEGIN TRANSACTION;
CREATE TABLE addresses (
    token_hash TEXT PRIMARY KEY,
    key INTEGER NOT NULL REFERENCES keys (number),
    task TEXT NOT NULL REFERENCES tasks (id),
    image INTEGER REFERENCES images (number),
    name TEXT,
    size INTEGER,
    claim INTEGER,
    at TEXT NOT NULL
  ) STRICT;
CREATE TABLE blockers (
    task TEXT NOT NULL REFERENCES tasks (id),
    blocker TEXT NOT NULL REFERENCES tasks (id),
    PRIMARY KEY (task, blocker)
  ) STRICT;
CREATE TABLE changes (
    row INTEGER PRIMARY KEY AUTOINCREMENT,
    task TEXT NOT NULL REFERENCES tasks (id),
    field TEXT NOT NULL,
    old TEXT NOT NULL,
    new TEXT NOT NULL,
    actor TEXT NOT NULL,
    key INTEGER REFERENCES keys (number),
    claim INTEGER,
    at TEXT NOT NULL
  ) STRICT;
CREATE TABLE claims (
    task TEXT NOT NULL REFERENCES tasks (id),
    number INTEGER NOT NULL,
    secret_hash TEXT NOT NULL UNIQUE,
    key INTEGER NOT NULL REFERENCES keys (number),
    started_at TEXT NOT NULL,
    ended_at TEXT, active_at TEXT NOT NULL DEFAULT '', end_reason TEXT,
    PRIMARY KEY (task, number)
  ) STRICT;
INSERT INTO "claims" VALUES('HARB-1',1,'87ba625875f6445fcddcb4278fd51f8a2ce2f9cd795b3065332584534c5dfb82',1,'2027-01-04T09:00:00.000Z','2027-01-04T09:00:00.000Z','2027-01-04T09:00:00.000Z','moved');
INSERT INTO "claims" VALUES('HARB-2',1,'227165e3ae96498faf53a49ab8c8849693cac4413eeda84209c47f7707564a3b',1,'2027-01-04T09:00:00.000Z',NULL,'2027-01-04T09:00:00.000Z',NULL);
INSERT INTO "claims" VALUES('HARB-3',1,'17f34fa3776f1c5cf487452605ec4c0680455b5ceaf10dd09143ebd4e771699e',1,'2027-01-04T09:00:00.000Z',NULL,'2027-01-04T09:00:00.000Z',NULL);
INSERT INTO "claims" VALUES('HARB-4',1,'27a4f1ce172f7c7751f4502cc906c6907ec5dc7e0411603509b5c2f398ab2378',1,'2027-01-04T09:00:00.000Z','2027-01-04T09:00:00.000Z','2027-01-04T09:00:00.000Z','moved');
INSERT INTO "claims" VALUES('HARB-5',1,'f362627f0e576eacf06cad06cfa26bb4da2a70b699bfce91c43411d0e643ccda',1,'2027-01-04T09:00:00.000Z','2027-01-04T09:00:00.000Z','2027-01-04T09:00:00.000Z','moved');
CREATE TABLE comments (
    number INTEGER PRIMARY KEY AUTOINCREMENT,
    task TEXT NOT NULL REFERENCES tasks (id),
    text TEXT NOT NULL,
    actor TEXT NOT NULL,
    key INTEGER REFERENCES keys (number),
    claim INTEGER,
    at TEXT NOT NULL
  ) STRICT;
INSERT INTO "comments" VALUES(1,'HARB-1','A comment','agent',1,NULL,'2027-01-04T09:00:00.000Z');
CREATE TABLE deletions (
    row INTEGER PRIMARY KEY AUTOINCREMENT,
    kind TEXT NOT NULL,
    project TEXT NOT NULL REFERENCES projects (key),
    actor TEXT NOT NULL,
    at TEXT NOT NULL
  , task TEXT REFERENCES tasks (id)) STRICT;
CREATE TABLE handovers (
    task TEXT NOT NULL,
    submission INTEGER NOT NULL,
    summary TEXT NOT NULL,
    how_to_check TEXT NOT NULL,
    key INTEGER NOT NULL REFERENCES keys (number),
    claim INTEGER NOT NULL,
    at TEXT NOT NULL, last_change INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (task, submission),
    FOREIGN KEY (task, submission) REFERENCES submissions (task, number)
  ) STRICT;
INSERT INTO "handovers" VALUES('HARB-1',1,'It works.','Open it.',1,1,'2027-01-04T09:00:00.000Z',0);
INSERT INTO "handovers" VALUES('HARB-4',1,'It works.','Open it.',1,1,'2027-01-04T09:00:00.000Z',0);
INSERT INTO "handovers" VALUES('HARB-5',1,'It works.','Open it.',1,1,'2027-01-04T09:00:00.000Z',0);
CREATE TABLE images (
    number INTEGER PRIMARY KEY AUTOINCREMENT,
    task TEXT NOT NULL REFERENCES tasks (id),
    name TEXT NOT NULL,
    type TEXT NOT NULL,
    size INTEGER NOT NULL,
    width INTEGER NOT NULL,
    height INTEGER NOT NULL,
    preview INTEGER NOT NULL,
    actor TEXT NOT NULL,
    key INTEGER REFERENCES keys (number),
    claim INTEGER,
    at TEXT NOT NULL
  ) STRICT;
CREATE TABLE keys (
    number INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL UNIQUE COLLATE NOCASE,
    key_hash TEXT NOT NULL UNIQUE,
    created_at TEXT NOT NULL,
    revoked_at TEXT
  ) STRICT;
INSERT INTO "keys" VALUES(1,'Claude','5cd0cf473120a0322affc0941300f3d273926b8a3c354728a14743c6235bf31a','2027-01-04T09:00:00.000Z',NULL);
INSERT INTO "keys" VALUES(2,'Codex','1dce7003f5ea5c6b46fd258ba8119cf5a0fd5b1b8c4f573c307ba272d83c74d0','2027-01-04T09:00:00.000Z',NULL);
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
INSERT INTO "moves" VALUES(2,'HARB-1','active','agent',1,1,'2027-01-04T09:00:00.000Z','',NULL);
INSERT INTO "moves" VALUES(3,'HARB-1','review','agent',1,1,'2027-01-04T09:00:00.000Z','',1);
INSERT INTO "moves" VALUES(4,'HARB-1','done','agent',1,1,'2027-01-04T09:00:00.000Z','',NULL);
INSERT INTO "moves" VALUES(5,'HARB-2','ready','owner',NULL,NULL,'2027-01-04T09:00:00.000Z','',NULL);
INSERT INTO "moves" VALUES(6,'HARB-2','active','agent',1,1,'2027-01-04T09:00:00.000Z','',NULL);
INSERT INTO "moves" VALUES(7,'HARB-2','review','agent',1,1,'2027-01-04T09:00:00.000Z','',1);
INSERT INTO "moves" VALUES(8,'HARB-2','active','system',NULL,NULL,'2027-01-04T09:00:00.000Z','',1);
INSERT INTO "moves" VALUES(9,'HARB-3','ready','owner',NULL,NULL,'2027-01-04T09:00:00.000Z','',NULL);
INSERT INTO "moves" VALUES(10,'HARB-3','active','agent',1,1,'2027-01-04T09:00:00.000Z','',NULL);
INSERT INTO "moves" VALUES(11,'HARB-3','review','agent',1,1,'2027-01-04T09:00:00.000Z','',1);
INSERT INTO "moves" VALUES(12,'HARB-4','ready','owner',NULL,NULL,'2027-01-04T09:00:00.000Z','',NULL);
INSERT INTO "moves" VALUES(13,'HARB-4','active','agent',1,1,'2027-01-04T09:00:00.000Z','',NULL);
INSERT INTO "moves" VALUES(14,'HARB-4','review','agent',1,1,'2027-01-04T09:00:00.000Z','',1);
INSERT INTO "moves" VALUES(15,'HARB-4','done','agent',1,1,'2027-01-04T09:00:00.000Z','',NULL);
INSERT INTO "moves" VALUES(16,'HARB-4','ready','owner',NULL,NULL,'2027-01-04T09:00:00.000Z','Not yet',NULL);
INSERT INTO "moves" VALUES(17,'HARB-5','ready','owner',NULL,NULL,'2027-01-04T09:00:00.000Z','',NULL);
INSERT INTO "moves" VALUES(18,'HARB-5','active','agent',1,1,'2027-01-04T09:00:00.000Z','',NULL);
INSERT INTO "moves" VALUES(19,'HARB-5','review','agent',1,1,'2027-01-04T09:00:00.000Z','',1);
INSERT INTO "moves" VALUES(20,'HARB-5','done','agent',1,1,'2027-01-04T09:00:00.000Z','',NULL);
INSERT INTO "moves" VALUES(21,'HARB-5','completed','owner',NULL,NULL,'2027-01-04T09:00:00.000Z','',NULL);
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
INSERT INTO "projects" VALUES('HARB','Harbor',5,'2027-01-04T09:00:00.000Z');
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
CREATE TABLE requests (
    key INTEGER NOT NULL REFERENCES keys (number),
    tool TEXT NOT NULL,
    request_hash TEXT NOT NULL,
    input_hash TEXT NOT NULL,
    result TEXT NOT NULL,
    at TEXT NOT NULL,
    PRIMARY KEY (key, tool, request_hash)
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
INSERT INTO "reviews" VALUES('HARB-1',1,'R','approve','[]',2,'2027-01-04T09:00:00.000Z');
INSERT INTO "reviews" VALUES('HARB-2',1,'R','request_changes','["Finding 1"]',2,'2027-01-04T09:00:00.000Z');
INSERT INTO "reviews" VALUES('HARB-3',1,'R','approve','[]',2,'2027-01-04T09:00:00.000Z');
INSERT INTO "reviews" VALUES('HARB-4',1,'R','approve','[]',2,'2027-01-04T09:00:00.000Z');
INSERT INTO "reviews" VALUES('HARB-5',1,'R','approve','[]',2,'2027-01-04T09:00:00.000Z');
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
INSERT INTO "submissions" VALUES('HARB-1',1,'r1','',1,1,'2027-01-04T09:00:00.000Z');
INSERT INTO "submissions" VALUES('HARB-2',1,'r1','',1,1,'2027-01-04T09:00:00.000Z');
INSERT INTO "submissions" VALUES('HARB-3',1,'r1','',1,1,'2027-01-04T09:00:00.000Z');
INSERT INTO "submissions" VALUES('HARB-4',1,'r1','',1,1,'2027-01-04T09:00:00.000Z');
INSERT INTO "submissions" VALUES('HARB-5',1,'r1','',1,1,'2027-01-04T09:00:00.000Z');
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
  , priority TEXT NOT NULL DEFAULT 'normal', due TEXT, returned INTEGER NOT NULL DEFAULT 0, failed_reviews INTEGER NOT NULL DEFAULT 0, version INTEGER NOT NULL DEFAULT 1, checklist TEXT NOT NULL DEFAULT '[]', last_item INTEGER NOT NULL DEFAULT 0, labels TEXT NOT NULL DEFAULT '[]', links TEXT NOT NULL DEFAULT '[]') STRICT;
INSERT INTO "tasks" VALUES(1,'HARB-1','HARB','Is done','','done','2027-01-04T09:00:00.000Z','2027-01-04T09:00:00.000Z','owner',NULL,'normal',NULL,0,0,1,'[]',0,'[]','[]');
INSERT INTO "tasks" VALUES(2,'HARB-2','HARB','Is active','','active','2027-01-04T09:00:00.000Z','2027-01-04T09:00:00.000Z','owner',NULL,'normal',NULL,0,1,1,'[]',0,'[]','[]');
INSERT INTO "tasks" VALUES(3,'HARB-3','HARB','Is in review','','review','2027-01-04T09:00:00.000Z','2027-01-04T09:00:00.000Z','owner',NULL,'normal',NULL,0,0,1,'[]',0,'[]','[]');
INSERT INTO "tasks" VALUES(4,'HARB-4','HARB','Was sent back','','ready','2027-01-04T09:00:00.000Z','2027-01-04T09:00:00.000Z','owner',NULL,'normal',NULL,1,0,1,'[]',0,'[]','[]');
INSERT INTO "tasks" VALUES(5,'HARB-5','HARB','Is completed','','completed','2027-01-04T09:00:00.000Z','2027-01-04T09:00:00.000Z','owner',NULL,'normal',NULL,0,0,1,'[]',0,'[]','[]');
CREATE INDEX tasks_by_category ON tasks (category, created_at, row);
CREATE INDEX tasks_by_project ON tasks (project);
CREATE UNIQUE INDEX one_claim ON claims (task) WHERE ended_at IS NULL;
CREATE INDEX moves_by_task ON moves (task, row);
CREATE INDEX notes_by_task ON notes (task, row);
CREATE UNIQUE INDEX one_question ON questions (task) WHERE ended_at IS NULL;
CREATE INDEX blockers_by_blocker ON blockers (blocker);
CREATE INDEX changes_by_task ON changes (task, row);
CREATE INDEX comments_by_task ON comments (task, number);
CREATE INDEX images_by_task ON images (task, number);
DELETE FROM "sqlite_sequence";
INSERT INTO "sqlite_sequence" VALUES('keys',2);
INSERT INTO "sqlite_sequence" VALUES('tasks',5);
INSERT INTO "sqlite_sequence" VALUES('moves',21);
INSERT INTO "sqlite_sequence" VALUES('comments',1);
COMMIT;
PRAGMA user_version = 5;
