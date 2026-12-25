-- A database of version 7, written by the build of commit ccf45b6. All data is invented.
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
    ended_at TEXT, active_at TEXT NOT NULL DEFAULT '', end_reason TEXT, active_category TEXT NOT NULL DEFAULT 'active',
    PRIMARY KEY (task, number)
  ) STRICT;
INSERT INTO "claims" VALUES('HARB-1',1,'d0debeba29d30e8af251b3ae285fce57dd770edf0aaecc6a293511a7209af760',1,'2027-01-04T09:00:00.000Z','2027-01-04T09:35:00.000Z','2027-01-04T09:35:00.000Z','moved','done');
INSERT INTO "claims" VALUES('HARB-2',1,'6d9ed95126bc4d84f0213d08d9516375a81de13edc90705cfa38fbd135714620',1,'2027-01-04T09:35:00.000Z','2027-01-04T10:10:00.000Z','2027-01-04T10:10:00.000Z','moved','done');
INSERT INTO "claims" VALUES('HARB-3',1,'eec808477d1a6c0f80628ab9f3b2ce8d6112a8f299fecad682dff591756f146b',1,'2027-01-04T10:25:00.000Z',NULL,'2027-01-04T10:55:00.000Z',NULL,'review');
INSERT INTO "claims" VALUES('HARB-4',1,'f6b21c7de3570cba15094d80c9b959956413052dc68d48d164e3582b6786ab79',1,'2027-01-04T10:55:00.000Z',NULL,'2027-01-04T10:55:00.000Z',NULL,'active');
CREATE TABLE comments (
    number INTEGER PRIMARY KEY AUTOINCREMENT,
    task TEXT NOT NULL REFERENCES tasks (id),
    text TEXT NOT NULL,
    actor TEXT NOT NULL,
    key INTEGER REFERENCES keys (number),
    claim INTEGER,
    at TEXT NOT NULL
  ) STRICT;
INSERT INTO "comments" VALUES(1,'HARB-1','Which days?','owner',NULL,NULL,'2027-01-04T10:55:00.000Z');
CREATE TABLE deletions (
    row INTEGER PRIMARY KEY AUTOINCREMENT,
    kind TEXT NOT NULL,
    project TEXT NOT NULL REFERENCES projects (key),
    actor TEXT NOT NULL,
    at TEXT NOT NULL
  , task TEXT REFERENCES tasks (id)) STRICT;
INSERT INTO "deletions" VALUES(1,'comment','HARB','owner','2027-01-04T10:55:00.000Z','HARB-1');
INSERT INTO "deletions" VALUES(2,'task','HARB','owner','2027-01-04T10:55:00.000Z',NULL);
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
INSERT INTO "handovers" VALUES('HARB-1',1,'The page shows it.','Open the page.',1,1,'2027-01-04T09:35:00.000Z',0);
INSERT INTO "handovers" VALUES('HARB-2',1,'The page shows it.','Open the page.',1,1,'2027-01-04T10:10:00.000Z',0);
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
INSERT INTO "images" VALUES(1,'HARB-1','tides.png','image/png',139,40,30,1,'owner',NULL,NULL,'2027-01-04T10:55:00.000Z');
CREATE TABLE keys (
    number INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL UNIQUE COLLATE NOCASE,
    key_hash TEXT NOT NULL UNIQUE,
    created_at TEXT NOT NULL,
    revoked_at TEXT
  ) STRICT;
INSERT INTO "keys" VALUES(1,'Claude','6b94a34796b4681b95403748c2e456ba481093c8a1bdc3ba58fd6fb8913f184d','2027-01-04T09:00:00.000Z',NULL);
INSERT INTO "keys" VALUES(2,'Codex','6ff517d5c169dd0b47d42a465a8331bc11cfb669eece6b708a821e0bd1400e53','2027-01-04T09:00:00.000Z',NULL);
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
INSERT INTO "moves" VALUES(2,'HARB-2','ready','owner',NULL,NULL,'2027-01-04T09:00:00.000Z','',NULL);
INSERT INTO "moves" VALUES(3,'HARB-3','ready','owner',NULL,NULL,'2027-01-04T09:00:00.000Z','',NULL);
INSERT INTO "moves" VALUES(4,'HARB-4','ready','owner',NULL,NULL,'2027-01-04T09:00:00.000Z','',NULL);
INSERT INTO "moves" VALUES(6,'ANCH-1','ready','owner',NULL,NULL,'2027-01-04T09:00:00.000Z','',NULL);
INSERT INTO "moves" VALUES(7,'ANCH-2','ready','owner',NULL,NULL,'2027-01-04T09:00:00.000Z','',NULL);
INSERT INTO "moves" VALUES(8,'HARB-1','active','agent',1,1,'2027-01-04T09:00:00.000Z','',NULL);
INSERT INTO "moves" VALUES(9,'HARB-1','review','agent',1,1,'2027-01-04T09:30:00.000Z','',1);
INSERT INTO "moves" VALUES(10,'HARB-1','done','agent',1,1,'2027-01-04T09:35:00.000Z','',NULL);
INSERT INTO "moves" VALUES(11,'HARB-2','active','agent',1,1,'2027-01-04T09:35:00.000Z','',NULL);
INSERT INTO "moves" VALUES(12,'HARB-2','review','agent',1,1,'2027-01-04T10:05:00.000Z','',1);
INSERT INTO "moves" VALUES(13,'HARB-2','done','agent',1,1,'2027-01-04T10:10:00.000Z','',NULL);
INSERT INTO "moves" VALUES(14,'HARB-2','completed','owner',NULL,NULL,'2027-01-04T10:25:00.000Z','',NULL);
INSERT INTO "moves" VALUES(15,'HARB-3','active','agent',1,1,'2027-01-04T10:25:00.000Z','',NULL);
INSERT INTO "moves" VALUES(16,'HARB-3','review','agent',1,1,'2027-01-04T10:55:00.000Z','',1);
INSERT INTO "moves" VALUES(17,'HARB-4','active','agent',1,1,'2027-01-04T10:55:00.000Z','',NULL);
INSERT INTO "moves" VALUES(18,'ANCH-2','cancelled','agent',2,NULL,'2027-01-04T10:55:00.000Z','The old rope is good.',NULL);
INSERT INTO "moves" VALUES(19,'ANCH-3','backlog','agent',2,NULL,'2027-01-04T10:55:00.000Z','',NULL);
CREATE TABLE notes (
    row INTEGER PRIMARY KEY AUTOINCREMENT,
    task TEXT NOT NULL REFERENCES tasks (id),
    kind TEXT NOT NULL,
    text TEXT NOT NULL,
    key INTEGER NOT NULL REFERENCES keys (number),
    claim INTEGER NOT NULL,
    at TEXT NOT NULL
  ) STRICT;
INSERT INTO "notes" VALUES(1,'HARB-1','progress','Half is done.',1,1,'2027-01-04T09:20:00.000Z');
INSERT INTO "notes" VALUES(2,'HARB-2','progress','Half is done.',1,1,'2027-01-04T09:55:00.000Z');
INSERT INTO "notes" VALUES(3,'HARB-3','progress','Half is done.',1,1,'2027-01-04T10:45:00.000Z');
CREATE TABLE projects (
    key TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    last_number INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL
  ) STRICT;
INSERT INTO "projects" VALUES('HARB','Harbor',5,'2027-01-04T09:00:00.000Z');
INSERT INTO "projects" VALUES('ANCH','Anchor',3,'2027-01-04T09:00:00.000Z');
CREATE TABLE pulls (
    number INTEGER PRIMARY KEY AUTOINCREMENT,
    address TEXT NOT NULL UNIQUE COLLATE NOCASE,
    title TEXT NOT NULL,
    state TEXT NOT NULL,
    head TEXT NOT NULL,
    checks TEXT NOT NULL
  ) STRICT;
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
INSERT INTO "reviews" VALUES('HARB-1',1,'Codex','approve','[]',2,'2027-01-04T09:35:00.000Z');
INSERT INTO "reviews" VALUES('HARB-2',1,'Codex','approve','[]',2,'2027-01-04T10:10:00.000Z');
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
INSERT INTO "submissions" VALUES('HARB-1',1,'r1','',1,1,'2027-01-04T09:30:00.000Z',1);
INSERT INTO "submissions" VALUES('HARB-2',1,'r1','',1,1,'2027-01-04T10:05:00.000Z',0);
INSERT INTO "submissions" VALUES('HARB-3',1,'r1','',1,1,'2027-01-04T10:55:00.000Z',1);
CREATE TABLE task_pulls (
    task TEXT NOT NULL REFERENCES tasks (id),
    pull INTEGER NOT NULL REFERENCES pulls (number),
    place INTEGER NOT NULL,
    PRIMARY KEY (task, pull)
  ) STRICT;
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
INSERT INTO "tasks" VALUES(1,'HARB-1','HARB','Show tide times','For the next three days.','done','2027-01-04T09:35:00.000Z','2027-01-04T09:00:00.000Z','owner',NULL,'normal',NULL,0,0,1,'[]',0,'[]','[]');
INSERT INTO "tasks" VALUES(2,'HARB-2','HARB','Draw the pier map','','completed','2027-01-04T10:25:00.000Z','2027-01-04T09:00:00.000Z','owner',NULL,'normal',NULL,0,0,1,'[]',0,'[]','[]');
INSERT INTO "tasks" VALUES(3,'HARB-3','HARB','List the berths','','review','2027-01-04T10:55:00.000Z','2027-01-04T09:00:00.000Z','owner',NULL,'normal',NULL,0,0,1,'[]',0,'[]','[]');
INSERT INTO "tasks" VALUES(4,'HARB-4','HARB','Sort the boats','','active','2027-01-04T10:55:00.000Z','2027-01-04T09:00:00.000Z','owner',NULL,'normal',NULL,0,0,1,'[]',0,'[]','[]');
INSERT INTO "tasks" VALUES(6,'ANCH-1','ANCH','Paint the sign','','ready','2027-01-04T09:00:00.000Z','2027-01-04T09:00:00.000Z','owner',NULL,'high','2027-02-01',0,0,1,'[]',0,'[]','[]');
INSERT INTO "tasks" VALUES(7,'ANCH-2','ANCH','Order new rope','','cancelled','2027-01-04T10:55:00.000Z','2027-01-04T09:00:00.000Z','owner',NULL,'normal',NULL,0,0,1,'[]',0,'[]','[]');
INSERT INTO "tasks" VALUES(8,'ANCH-3','ANCH','Find the harbor bell','Ask at the office.','backlog','2027-01-04T10:55:00.000Z','2027-01-04T10:55:00.000Z','agent',2,'normal',NULL,0,0,1,'[]',0,'[]','[]');
CREATE TABLE time_entries (
    number INTEGER PRIMARY KEY AUTOINCREMENT,
    task TEXT NOT NULL REFERENCES tasks (id),
    kind TEXT NOT NULL,
    key INTEGER REFERENCES keys (number),
    claim INTEGER,
    started_at TEXT NOT NULL,
    ended_at TEXT
  ) STRICT;
INSERT INTO "time_entries" VALUES(1,'HARB-1','working',1,1,'2027-01-04T09:00:00.000Z','2027-01-04T09:30:00.000Z');
INSERT INTO "time_entries" VALUES(2,'HARB-1','review',1,1,'2027-01-04T09:30:00.000Z','2027-01-04T09:35:00.000Z');
INSERT INTO "time_entries" VALUES(3,'HARB-1','waiting',NULL,NULL,'2027-01-04T09:35:00.000Z',NULL);
INSERT INTO "time_entries" VALUES(4,'HARB-2','working',1,1,'2027-01-04T09:35:00.000Z','2027-01-04T10:05:00.000Z');
INSERT INTO "time_entries" VALUES(5,'HARB-2','review',1,1,'2027-01-04T10:05:00.000Z','2027-01-04T10:10:00.000Z');
INSERT INTO "time_entries" VALUES(6,'HARB-2','waiting',NULL,NULL,'2027-01-04T10:10:00.000Z','2027-01-04T10:25:00.000Z');
INSERT INTO "time_entries" VALUES(7,'HARB-3','working',1,1,'2027-01-04T10:25:00.000Z','2027-01-04T10:55:00.000Z');
INSERT INTO "time_entries" VALUES(8,'HARB-1','timer',NULL,NULL,'2027-01-04T10:55:00.000Z','2027-01-04T11:02:00.000Z');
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
CREATE INDEX time_entries_by_task ON time_entries (task, started_at);
CREATE INDEX time_entries_by_end ON time_entries (ended_at);
CREATE UNIQUE INDEX one_timer ON time_entries (kind) WHERE kind = 'timer' AND ended_at IS NULL;
CREATE UNIQUE INDEX one_waiting ON time_entries (task) WHERE kind = 'waiting' AND ended_at IS NULL;
DELETE FROM "sqlite_sequence";
INSERT INTO "sqlite_sequence" VALUES('time_entries',8);
INSERT INTO "sqlite_sequence" VALUES('keys',2);
INSERT INTO "sqlite_sequence" VALUES('tasks',8);
INSERT INTO "sqlite_sequence" VALUES('moves',19);
INSERT INTO "sqlite_sequence" VALUES('notes',3);
INSERT INTO "sqlite_sequence" VALUES('comments',2);
INSERT INTO "sqlite_sequence" VALUES('deletions',2);
INSERT INTO "sqlite_sequence" VALUES('images',1);
COMMIT;
PRAGMA user_version = 7;
