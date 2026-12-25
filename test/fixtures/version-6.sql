-- A database of version 6, written by the build of commit a3cf4da. All data is invented.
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
INSERT INTO "changes" VALUES(1,'HARB-1','pull_requests','','https://github.com/octo/harbor/pull/1','agent',1,1,'2027-01-04T09:00:00.000Z');
CREATE TABLE claims (
    task TEXT NOT NULL REFERENCES tasks (id),
    number INTEGER NOT NULL,
    secret_hash TEXT NOT NULL UNIQUE,
    key INTEGER NOT NULL REFERENCES keys (number),
    started_at TEXT NOT NULL,
    ended_at TEXT, active_at TEXT NOT NULL DEFAULT '', end_reason TEXT,
    PRIMARY KEY (task, number)
  ) STRICT;
INSERT INTO "claims" VALUES('HARB-1',1,'5cdbe646aa82a5ab017e5352a40c1da59ee64ab4358558b1d4fd70be715a3f70',1,'2027-01-04T09:00:00.000Z','2027-01-04T09:00:00.000Z','2027-01-04T09:00:00.000Z','moved');
INSERT INTO "claims" VALUES('HARB-2',1,'24f352001979a018c4bd6fa062ff5a5d6078ba9055c22088e60826dd210f1526',1,'2027-01-04T09:00:00.000Z',NULL,'2027-01-04T09:00:00.000Z',NULL);
INSERT INTO "claims" VALUES('HARB-3',1,'8400fa5eeec12ab7f1c641e171e97812b38b06e05f9b26cd5f75e586a595bbdf',1,'2027-01-04T09:00:00.000Z',NULL,'2027-01-04T09:00:00.000Z',NULL);
INSERT INTO "claims" VALUES('HARB-4',1,'f6f6623066ca7c7b1acc0d7bb58f655859a3660302465758cacdb79dabc176c2',1,'2027-01-04T09:00:00.000Z','2027-01-04T09:00:00.000Z','2027-01-04T09:00:00.000Z','asked');
INSERT INTO "claims" VALUES('HARB-5',1,'1647c9d8640dca283305c128353ca832b0136fa93fcbffce95cce91f495954ff',1,'2027-01-04T09:00:00.000Z','2027-01-04T09:00:00.000Z','2027-01-04T09:00:00.000Z','moved');
CREATE TABLE comments (
    number INTEGER PRIMARY KEY AUTOINCREMENT,
    task TEXT NOT NULL REFERENCES tasks (id),
    text TEXT NOT NULL,
    actor TEXT NOT NULL,
    key INTEGER REFERENCES keys (number),
    claim INTEGER,
    at TEXT NOT NULL
  ) STRICT;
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
INSERT INTO "handovers" VALUES('HARB-1',1,'It works.','Open it.',1,1,'2027-01-04T09:00:00.000Z',1);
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
INSERT INTO "keys" VALUES(1,'Claude','347e518823bc266cb068cab3565e3a5ef6b18a0b8216a6cdfb212c530c9defee','2027-01-04T09:00:00.000Z',NULL);
INSERT INTO "keys" VALUES(2,'Codex','ea010185f3132b9d781681a6e4af14470241815b1ce8e7eb3e539738ed46a3d3','2027-01-04T09:00:00.000Z',NULL);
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
INSERT INTO "moves" VALUES(7,'HARB-3','ready','owner',NULL,NULL,'2027-01-04T09:00:00.000Z','',NULL);
INSERT INTO "moves" VALUES(8,'HARB-3','active','agent',1,1,'2027-01-04T09:00:00.000Z','',NULL);
INSERT INTO "moves" VALUES(9,'HARB-3','review','agent',1,1,'2027-01-04T09:00:00.000Z','',1);
INSERT INTO "moves" VALUES(10,'HARB-4','ready','owner',NULL,NULL,'2027-01-04T09:00:00.000Z','',NULL);
INSERT INTO "moves" VALUES(11,'HARB-4','active','agent',1,1,'2027-01-04T09:00:00.000Z','',NULL);
INSERT INTO "moves" VALUES(12,'HARB-4','ready','agent',1,1,'2027-01-04T09:00:00.000Z','',NULL);
INSERT INTO "moves" VALUES(13,'HARB-5','ready','owner',NULL,NULL,'2027-01-04T09:00:00.000Z','',NULL);
INSERT INTO "moves" VALUES(14,'HARB-5','active','agent',1,1,'2027-01-04T09:00:00.000Z','',NULL);
INSERT INTO "moves" VALUES(15,'HARB-5','review','agent',1,1,'2027-01-04T09:00:00.000Z','',1);
INSERT INTO "moves" VALUES(16,'HARB-5','done','agent',1,1,'2027-01-04T09:00:00.000Z','',NULL);
INSERT INTO "moves" VALUES(17,'HARB-5','completed','owner',NULL,NULL,'2027-01-04T09:00:00.000Z','',NULL);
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
CREATE TABLE pulls (
    number INTEGER PRIMARY KEY AUTOINCREMENT,
    address TEXT NOT NULL UNIQUE COLLATE NOCASE,
    title TEXT NOT NULL,
    state TEXT NOT NULL,
    head TEXT NOT NULL,
    checks TEXT NOT NULL
  ) STRICT;
INSERT INTO "pulls" VALUES(1,'https://github.com/octo/harbor/pull/1','Title of octo/harbor#1','open','1111111111111111111111111111111111111111','passing');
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
INSERT INTO "questions" VALUES(1,'HARB-4',1,'Which?','[]','agent',1,1,'2027-01-04T09:00:00.000Z',NULL,NULL,NULL,'off',0);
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
INSERT INTO "reviews" VALUES('HARB-5',1,'R','approve','[]',2,'2027-01-04T09:00:00.000Z');
CREATE TABLE sessions (
    token_hash TEXT PRIMARY KEY,
    origin TEXT NOT NULL,
    used_at TEXT NOT NULL
  ) STRICT;
CREATE TABLE settings (name TEXT PRIMARY KEY, value TEXT NOT NULL) STRICT;
CREATE TABLE submission_pulls (
    task TEXT NOT NULL,
    submission INTEGER NOT NULL,
    pull INTEGER NOT NULL REFERENCES pulls (number),
    place INTEGER NOT NULL,
    head TEXT NOT NULL,
    PRIMARY KEY (task, submission, pull),
    FOREIGN KEY (task, submission) REFERENCES submissions (task, number)
  ) STRICT;
INSERT INTO "submission_pulls" VALUES('HARB-1',1,1,0,'1111111111111111111111111111111111111111');
CREATE TABLE submissions (
    task TEXT NOT NULL REFERENCES tasks (id),
    number INTEGER NOT NULL,
    revision TEXT NOT NULL,
    note TEXT NOT NULL,
    key INTEGER NOT NULL REFERENCES keys (number),
    claim INTEGER NOT NULL,
    at TEXT NOT NULL, valid INTEGER NOT NULL DEFAULT 1,
    PRIMARY KEY (task, number)
  ) STRICT;
INSERT INTO "submissions" VALUES('HARB-1',1,'','',1,1,'2027-01-04T09:00:00.000Z',1);
INSERT INTO "submissions" VALUES('HARB-3',1,'r1','',1,1,'2027-01-04T09:00:00.000Z',1);
INSERT INTO "submissions" VALUES('HARB-5',1,'r1','',1,1,'2027-01-04T09:00:00.000Z',0);
CREATE TABLE task_pulls (
    task TEXT NOT NULL REFERENCES tasks (id),
    pull INTEGER NOT NULL REFERENCES pulls (number),
    place INTEGER NOT NULL,
    PRIMARY KEY (task, pull)
  ) STRICT;
INSERT INTO "task_pulls" VALUES('HARB-1',1,0);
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
INSERT INTO "tasks" VALUES(2,'HARB-2','HARB','Is active','','active','2027-01-04T09:00:00.000Z','2027-01-04T09:00:00.000Z','owner',NULL,'normal',NULL,0,0,1,'[]',0,'[]','[]');
INSERT INTO "tasks" VALUES(3,'HARB-3','HARB','Is in review','','review','2027-01-04T09:00:00.000Z','2027-01-04T09:00:00.000Z','owner',NULL,'normal',NULL,0,0,1,'[]',0,'[]','[]');
INSERT INTO "tasks" VALUES(4,'HARB-4','HARB','Has a question','','ready','2027-01-04T09:00:00.000Z','2027-01-04T09:00:00.000Z','owner',NULL,'normal',NULL,0,0,1,'[]',0,'[]','[]');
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
CREATE INDEX task_pulls_by_pull ON task_pulls (pull);
CREATE INDEX submission_pulls_by_pull ON submission_pulls (pull);
DELETE FROM "sqlite_sequence";
INSERT INTO "sqlite_sequence" VALUES('keys',2);
INSERT INTO "sqlite_sequence" VALUES('tasks',5);
INSERT INTO "sqlite_sequence" VALUES('moves',17);
INSERT INTO "sqlite_sequence" VALUES('pulls',1);
INSERT INTO "sqlite_sequence" VALUES('changes',1);
INSERT INTO "sqlite_sequence" VALUES('questions',1);
COMMIT;
PRAGMA user_version = 6;
