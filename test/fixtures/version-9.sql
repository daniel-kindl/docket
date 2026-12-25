-- A database of version 9, written by the build of commit 8810336. All data is invented.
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
INSERT INTO "changes" VALUES(1,'HARB-1','labels','','údržba, Light','owner',NULL,NULL,'2027-01-04T09:01:00.000Z');
CREATE TABLE claims (
    task TEXT NOT NULL REFERENCES tasks (id),
    number INTEGER NOT NULL,
    secret_hash TEXT NOT NULL UNIQUE,
    key INTEGER NOT NULL REFERENCES keys (number),
    started_at TEXT NOT NULL,
    ended_at TEXT, active_at TEXT NOT NULL DEFAULT '', end_reason TEXT, active_category TEXT NOT NULL DEFAULT 'active',
    PRIMARY KEY (task, number)
  ) STRICT;
INSERT INTO "claims" VALUES('HARB-1',1,'aedfdb4a3e64f623ec46b235ebb957f354d059308ae3bced05a7f2159274f591',1,'2027-01-04T09:02:00.000Z',NULL,'2027-01-04T09:02:00.000Z',NULL,'active');
INSERT INTO "claims" VALUES('HARB-2',1,'642345d5036a2848196964c267406f981141ec21a39916dfc7a9904d416959f2',1,'2027-01-04T09:02:00.000Z','2027-01-04T09:02:00.000Z','2027-01-04T09:02:00.000Z','moved','done');
CREATE TABLE comments (
    number INTEGER PRIMARY KEY AUTOINCREMENT,
    task TEXT NOT NULL REFERENCES tasks (id),
    text TEXT NOT NULL,
    actor TEXT NOT NULL,
    key INTEGER REFERENCES keys (number),
    claim INTEGER,
    at TEXT NOT NULL
  ) STRICT;
INSERT INTO "comments" VALUES(1,'HARB-1','Zkontroluj kabeláž u majáku.','owner',NULL,NULL,'2027-01-04T09:01:00.000Z');
INSERT INTO "comments" VALUES(2,'HARB-1','Vyměněna pojistka, ještě kontroluji.','agent',1,1,'2027-01-04T09:02:00.000Z');
INSERT INTO "comments" VALUES(3,'ANCH-1','Lano objednám v přístavu.','agent',2,NULL,'2027-01-04T09:02:00.000Z');
CREATE TABLE deleted_keys (key_hash TEXT PRIMARY KEY) STRICT;
CREATE TABLE "deletions" (
    row INTEGER PRIMARY KEY AUTOINCREMENT,
    kind TEXT NOT NULL,
    project TEXT,
    actor TEXT NOT NULL,
    at TEXT NOT NULL,
    task TEXT REFERENCES tasks (id)
  ) STRICT;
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
INSERT INTO "handovers" VALUES('HARB-2',1,'It works.','Open it.',1,1,'2027-01-04T09:02:00.000Z',0);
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
INSERT INTO "images" VALUES(1,'HARB-1','náčrt-mola.png','image/png',102,20,10,1,'owner',NULL,NULL,'2027-01-04T09:02:00.000Z');
CREATE TABLE keys (
    number INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL UNIQUE COLLATE NOCASE,
    key_hash TEXT NOT NULL UNIQUE,
    created_at TEXT NOT NULL,
    revoked_at TEXT
  ) STRICT;
INSERT INTO "keys" VALUES(1,'Claude','97ea74359896bf85a6a4a7b7b8e3a2de128749f6b5922fcbb8e34a15acace2a6','2027-01-04T09:00:00.000Z',NULL);
INSERT INTO "keys" VALUES(2,'Codex','24ebefe3d7a005ea5ae4c9610f22ab167fdbb533b4fa5828dd6ca1110bdccdb9','2027-01-04T09:00:00.000Z',NULL);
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
INSERT INTO "moves" VALUES(1,'HARB-1','ready','owner',NULL,NULL,'2027-01-04T09:01:00.000Z','',NULL);
INSERT INTO "moves" VALUES(2,'HARB-2','ready','owner',NULL,NULL,'2027-01-04T09:01:00.000Z','',NULL);
INSERT INTO "moves" VALUES(3,'ANCH-1','ready','owner',NULL,NULL,'2027-01-04T09:01:00.000Z','',NULL);
INSERT INTO "moves" VALUES(4,'HARB-1','active','agent',1,1,'2027-01-04T09:02:00.000Z','',NULL);
INSERT INTO "moves" VALUES(5,'HARB-2','active','agent',1,1,'2027-01-04T09:02:00.000Z','',NULL);
INSERT INTO "moves" VALUES(6,'HARB-2','review','agent',1,1,'2027-01-04T09:02:00.000Z','',1);
INSERT INTO "moves" VALUES(7,'HARB-2','done','agent',1,1,'2027-01-04T09:02:00.000Z','',NULL);
INSERT INTO "moves" VALUES(8,'HARB-2','completed','owner',NULL,NULL,'2027-01-04T09:02:00.000Z','',NULL);
INSERT INTO "moves" VALUES(9,'ANCH-2','backlog','agent',1,NULL,'2027-01-04T09:02:00.000Z','',NULL);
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
  , workspace INTEGER REFERENCES workspaces (number), position INTEGER NOT NULL DEFAULT 0, repository TEXT, description TEXT NOT NULL DEFAULT '', archived_at TEXT, agents_complete INTEGER NOT NULL DEFAULT 0, actor TEXT NOT NULL DEFAULT 'owner', actor_key INTEGER REFERENCES keys (number)) STRICT;
INSERT INTO "projects" VALUES('HARB','Harbor',2,'2027-01-04T09:00:00.000Z',1,1,NULL,'',NULL,0,'owner',NULL);
INSERT INTO "projects" VALUES('ANCH','Anchor',2,'2027-01-04T09:00:00.000Z',2,1,NULL,'',NULL,0,'owner',NULL);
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
INSERT INTO "reviews" VALUES('HARB-2',1,'R','approve','[]',2,'2027-01-04T09:02:00.000Z');
CREATE TABLE sessions (
    token_hash TEXT PRIMARY KEY,
    origin TEXT NOT NULL,
    used_at TEXT NOT NULL
  ) STRICT;
CREATE TABLE settings (name TEXT PRIMARY KEY, value TEXT NOT NULL) STRICT;
CREATE TABLE statuses (
    number INTEGER PRIMARY KEY AUTOINCREMENT,
    project TEXT NOT NULL REFERENCES projects (key),
    category TEXT NOT NULL,
    name TEXT NOT NULL,
    -- The place inside the category. The first one is the default.
    position INTEGER NOT NULL,
    actor TEXT NOT NULL,
    actor_key INTEGER REFERENCES keys (number)
  ) STRICT;
INSERT INTO "statuses" VALUES(1,'HARB','backlog','Backlog',1,'system',NULL);
INSERT INTO "statuses" VALUES(2,'HARB','ready','Ready',1,'system',NULL);
INSERT INTO "statuses" VALUES(3,'HARB','active','Active',1,'system',NULL);
INSERT INTO "statuses" VALUES(4,'HARB','review','Review',1,'system',NULL);
INSERT INTO "statuses" VALUES(5,'HARB','done','Done',1,'system',NULL);
INSERT INTO "statuses" VALUES(6,'HARB','completed','Completed',1,'system',NULL);
INSERT INTO "statuses" VALUES(7,'HARB','cancelled','Cancelled',1,'system',NULL);
INSERT INTO "statuses" VALUES(8,'ANCH','backlog','Backlog',1,'system',NULL);
INSERT INTO "statuses" VALUES(9,'ANCH','ready','Ready',2,'system',NULL);
INSERT INTO "statuses" VALUES(10,'ANCH','active','Active',1,'system',NULL);
INSERT INTO "statuses" VALUES(11,'ANCH','review','Review',1,'system',NULL);
INSERT INTO "statuses" VALUES(12,'ANCH','done','Done',1,'system',NULL);
INSERT INTO "statuses" VALUES(13,'ANCH','completed','Completed',1,'system',NULL);
INSERT INTO "statuses" VALUES(14,'ANCH','cancelled','Cancelled',1,'system',NULL);
INSERT INTO "statuses" VALUES(15,'HARB','review','Playtest',2,'owner',NULL);
INSERT INTO "statuses" VALUES(16,'ANCH','ready','Brzy',1,'owner',NULL);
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
INSERT INTO "submissions" VALUES('HARB-2',1,'r1','',1,1,'2027-01-04T09:02:00.000Z',0);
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
  , priority TEXT NOT NULL DEFAULT 'normal', due TEXT, returned INTEGER NOT NULL DEFAULT 0, failed_reviews INTEGER NOT NULL DEFAULT 0, version INTEGER NOT NULL DEFAULT 1, checklist TEXT NOT NULL DEFAULT '[]', last_item INTEGER NOT NULL DEFAULT 0, labels TEXT NOT NULL DEFAULT '[]', links TEXT NOT NULL DEFAULT '[]', status INTEGER REFERENCES statuses (number)) STRICT;
INSERT INTO "tasks" VALUES(1,'HARB-1','HARB','Opravit přístavní světlo','Žárovka na molu bliká.','active','2027-01-04T09:02:00.000Z','2027-01-04T09:01:00.000Z','owner',NULL,'high','2027-01-08',0,0,1,'[]',0,'["údržba","Light"]','[]',3);
INSERT INTO "tasks" VALUES(2,'HARB-2','HARB','Draw the pier map','Include the fuel dock.','completed','2027-01-04T09:02:00.000Z','2027-01-04T09:01:00.000Z','owner',NULL,'normal',NULL,0,0,1,'[]',0,'[]','[]',6);
INSERT INTO "tasks" VALUES(3,'ANCH-1','ANCH','Koupit nové lano','Staré je roztřepené.','ready','2027-01-04T09:01:00.000Z','2027-01-04T09:01:00.000Z','owner',NULL,'normal',NULL,0,0,1,'[]',0,'[]','[]',16);
INSERT INTO "tasks" VALUES(4,'ANCH-2','ANCH','Najít zvon','Bronze bell.','backlog','2027-01-04T09:02:00.000Z','2027-01-04T09:02:00.000Z','agent',1,'normal',NULL,0,0,1,'[]',0,'["údržba"]','[]',8);
CREATE TABLE time_entries (
    number INTEGER PRIMARY KEY AUTOINCREMENT,
    task TEXT NOT NULL REFERENCES tasks (id),
    kind TEXT NOT NULL,
    key INTEGER REFERENCES keys (number),
    claim INTEGER,
    started_at TEXT NOT NULL,
    ended_at TEXT
  ) STRICT;
CREATE TABLE workspaces (
    number INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    position INTEGER NOT NULL,
    archived_at TEXT
  , actor TEXT NOT NULL DEFAULT 'owner', actor_key INTEGER REFERENCES keys (number)) STRICT;
INSERT INTO "workspaces" VALUES(1,'General',1,NULL,'system',NULL);
INSERT INTO "workspaces" VALUES(2,'Dílna',2,NULL,'owner',NULL);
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
CREATE INDEX statuses_by_project ON statuses (project, category, position);
CREATE INDEX tasks_by_status ON tasks (status);
DELETE FROM "sqlite_sequence";
INSERT INTO "sqlite_sequence" VALUES('time_entries',1);
INSERT INTO "sqlite_sequence" VALUES('workspaces',2);
INSERT INTO "sqlite_sequence" VALUES('deletions',0);
INSERT INTO "sqlite_sequence" VALUES('statuses',16);
INSERT INTO "sqlite_sequence" VALUES('keys',2);
INSERT INTO "sqlite_sequence" VALUES('tasks',4);
INSERT INTO "sqlite_sequence" VALUES('moves',9);
INSERT INTO "sqlite_sequence" VALUES('changes',1);
INSERT INTO "sqlite_sequence" VALUES('comments',3);
INSERT INTO "sqlite_sequence" VALUES('images',1);
COMMIT;
PRAGMA user_version = 9;
