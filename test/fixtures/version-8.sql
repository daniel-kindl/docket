-- A database of version 8, written by the build of commit b15456d. All data is invented.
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
INSERT INTO "claims" VALUES('HARB-1',1,'8599ce308aca900eb71cf7dc32df5baf651f5ad790a3b9851fc94dad0f24ad98',1,'2027-01-04T09:00:00.000Z','2027-01-04T09:30:00.000Z','2027-01-04T09:30:00.000Z','moved','done');
INSERT INTO "claims" VALUES('HARB-2',1,'06830bdb38dc59fa5925f71f2118f56dea9314173e959e063c4a2eb4e8384240',1,'2027-01-04T09:30:00.000Z','2027-01-04T10:00:00.000Z','2027-01-04T10:00:00.000Z','moved','done');
INSERT INTO "claims" VALUES('HARB-3',1,'dfc45f407db996e840d6f02a479ac6ea50e6dec3ec7cf686d811633814792a3d',1,'2027-01-04T10:00:00.000Z',NULL,'2027-01-04T10:00:00.000Z',NULL,'review');
INSERT INTO "claims" VALUES('HARB-4',1,'afdbdd7499b722119c0512f73d910c928e05812e389b48d7ec860633575d1c4a',1,'2027-01-04T10:00:00.000Z',NULL,'2027-01-04T10:00:00.000Z',NULL,'active');
INSERT INTO "claims" VALUES('HARB-8',1,'7203d83ddc831a754828f763d629c8126eedabdf5f912bd9f9405deb8ce9945f',1,'2027-01-04T10:00:00.000Z','2027-01-04T10:00:00.000Z','2027-01-04T10:00:00.000Z','asked','ready');
CREATE TABLE comments (
    number INTEGER PRIMARY KEY AUTOINCREMENT,
    task TEXT NOT NULL REFERENCES tasks (id),
    text TEXT NOT NULL,
    actor TEXT NOT NULL,
    key INTEGER REFERENCES keys (number),
    claim INTEGER,
    at TEXT NOT NULL
  ) STRICT;
INSERT INTO "comments" VALUES(1,'HARB-1','Which days?','owner',NULL,NULL,'2027-01-04T10:00:00.000Z');
CREATE TABLE deleted_keys (key_hash TEXT PRIMARY KEY) STRICT;
INSERT INTO "deleted_keys" VALUES('966f5b89b5d5af954d8bc9858c0d7aa4da8546905b9e31b705c995e84d3b6915');
CREATE TABLE "deletions" (
    row INTEGER PRIMARY KEY AUTOINCREMENT,
    kind TEXT NOT NULL,
    project TEXT,
    actor TEXT NOT NULL,
    at TEXT NOT NULL,
    task TEXT REFERENCES tasks (id)
  ) STRICT;
INSERT INTO "deletions" VALUES(1,'comment','HARB','owner','2027-01-04T10:00:00.000Z','HARB-1');
INSERT INTO "deletions" VALUES(2,'task','HARB','owner','2027-01-04T10:00:00.000Z',NULL);
INSERT INTO "deletions" VALUES(3,'task',NULL,'owner','2027-01-04T10:00:00.000Z',NULL);
INSERT INTO "deletions" VALUES(4,'project',NULL,'owner','2027-01-04T10:00:00.000Z',NULL);
INSERT INTO "deletions" VALUES(5,'workspace',NULL,'owner','2027-01-04T10:00:00.000Z',NULL);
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
INSERT INTO "handovers" VALUES('HARB-1',1,'It works.','Open it.',1,1,'2027-01-04T09:30:00.000Z',0);
INSERT INTO "handovers" VALUES('HARB-2',1,'It works.','Open it.',1,1,'2027-01-04T10:00:00.000Z',0);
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
INSERT INTO "keys" VALUES(1,'Claude','cc5cf60b42380616be83ab518b0628ab9cc75bbca1bf0aa84871254ed1eb46c7','2027-01-04T09:00:00.000Z',NULL);
INSERT INTO "keys" VALUES(2,'Codex','ebdf343d21e8e1954e03c735e31e15e4c01165d2ff1526f4e7665542ae8d3414','2027-01-04T09:00:00.000Z',NULL);
INSERT INTO "keys" VALUES(3,'Gemini','9444b41e522e23eef62c3e0d61d6e2033f6ddac1278a961461e909358b4b115e','2027-01-04T09:00:00.000Z','2027-01-04T10:00:00.000Z');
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
INSERT INTO "moves" VALUES(3,'HARB-1','review','agent',1,1,'2027-01-04T09:30:00.000Z','',1);
INSERT INTO "moves" VALUES(4,'HARB-1','done','agent',1,1,'2027-01-04T09:30:00.000Z','',NULL);
INSERT INTO "moves" VALUES(5,'HARB-2','ready','owner',NULL,NULL,'2027-01-04T09:30:00.000Z','',NULL);
INSERT INTO "moves" VALUES(6,'HARB-2','active','agent',1,1,'2027-01-04T09:30:00.000Z','',NULL);
INSERT INTO "moves" VALUES(7,'HARB-2','review','agent',1,1,'2027-01-04T10:00:00.000Z','',1);
INSERT INTO "moves" VALUES(8,'HARB-2','done','agent',1,1,'2027-01-04T10:00:00.000Z','',NULL);
INSERT INTO "moves" VALUES(9,'HARB-2','completed','owner',NULL,NULL,'2027-01-04T10:00:00.000Z','',NULL);
INSERT INTO "moves" VALUES(10,'HARB-3','ready','owner',NULL,NULL,'2027-01-04T10:00:00.000Z','',NULL);
INSERT INTO "moves" VALUES(11,'HARB-3','active','agent',1,1,'2027-01-04T10:00:00.000Z','',NULL);
INSERT INTO "moves" VALUES(12,'HARB-3','review','agent',1,1,'2027-01-04T10:00:00.000Z','',1);
INSERT INTO "moves" VALUES(13,'HARB-4','ready','owner',NULL,NULL,'2027-01-04T10:00:00.000Z','',NULL);
INSERT INTO "moves" VALUES(14,'HARB-4','active','agent',1,1,'2027-01-04T10:00:00.000Z','',NULL);
INSERT INTO "moves" VALUES(15,'HARB-5','ready','owner',NULL,NULL,'2027-01-04T10:00:00.000Z','',NULL);
INSERT INTO "moves" VALUES(16,'HARB-6','ready','owner',NULL,NULL,'2027-01-04T10:00:00.000Z','',NULL);
INSERT INTO "moves" VALUES(17,'HARB-6','cancelled','agent',1,NULL,'2027-01-04T10:00:00.000Z','The old rope is good.',NULL);
INSERT INTO "moves" VALUES(18,'HARB-7','backlog','agent',1,NULL,'2027-01-04T10:00:00.000Z','',NULL);
INSERT INTO "moves" VALUES(19,'HARB-8','ready','owner',NULL,NULL,'2027-01-04T10:00:00.000Z','',NULL);
INSERT INTO "moves" VALUES(20,'HARB-8','active','agent',1,1,'2027-01-04T10:00:00.000Z','',NULL);
INSERT INTO "moves" VALUES(21,'HARB-8','ready','agent',1,1,'2027-01-04T10:00:00.000Z','',NULL);
INSERT INTO "moves" VALUES(22,'ANCH-1','ready','owner',NULL,NULL,'2027-01-04T10:00:00.000Z','',NULL);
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
  , workspace INTEGER REFERENCES workspaces (number), position INTEGER NOT NULL DEFAULT 0, repository TEXT, description TEXT NOT NULL DEFAULT '', archived_at TEXT, agents_complete INTEGER NOT NULL DEFAULT 0) STRICT;
INSERT INTO "projects" VALUES('HARB','Harbor',9,'2027-01-04T09:00:00.000Z',1,1,NULL,'',NULL,0);
INSERT INTO "projects" VALUES('ANCH','Anchor',1,'2027-01-04T09:00:00.000Z',3,1,NULL,'Ropes first.','2027-01-04T10:00:00.000Z',0);
INSERT INTO "projects" VALUES('BUOY','Buoy',0,'2027-01-04T09:00:00.000Z',3,2,NULL,'',NULL,0);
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
INSERT INTO "questions" VALUES(1,'HARB-8',1,'Which color?','[]','agent',1,1,'2027-01-04T10:00:00.000Z',NULL,NULL,NULL,'off',0);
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
INSERT INTO "reviews" VALUES('HARB-1',1,'R','approve','[]',2,'2027-01-04T09:30:00.000Z');
INSERT INTO "reviews" VALUES('HARB-2',1,'R','approve','[]',2,'2027-01-04T10:00:00.000Z');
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
INSERT INTO "submissions" VALUES('HARB-2',1,'r1','',1,1,'2027-01-04T10:00:00.000Z',0);
INSERT INTO "submissions" VALUES('HARB-3',1,'r1','',1,1,'2027-01-04T10:00:00.000Z',1);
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
INSERT INTO "tasks" VALUES(1,'HARB-1','HARB','Show tide times','','done','2027-01-04T09:30:00.000Z','2027-01-04T09:00:00.000Z','owner',NULL,'normal',NULL,0,0,1,'[]',0,'[]','[]');
INSERT INTO "tasks" VALUES(2,'HARB-2','HARB','Draw the pier map','','completed','2027-01-04T10:00:00.000Z','2027-01-04T09:30:00.000Z','owner',NULL,'normal',NULL,0,0,1,'[]',0,'[]','[]');
INSERT INTO "tasks" VALUES(3,'HARB-3','HARB','List the berths','','review','2027-01-04T10:00:00.000Z','2027-01-04T10:00:00.000Z','owner',NULL,'normal',NULL,0,0,1,'[]',0,'[]','[]');
INSERT INTO "tasks" VALUES(4,'HARB-4','HARB','Sort the boats','','active','2027-01-04T10:00:00.000Z','2027-01-04T10:00:00.000Z','owner',NULL,'normal',NULL,0,0,1,'[]',0,'[]','[]');
INSERT INTO "tasks" VALUES(5,'HARB-5','HARB','Paint the sign','','ready','2027-01-04T10:00:00.000Z','2027-01-04T10:00:00.000Z','owner',NULL,'normal',NULL,0,0,1,'[]',0,'[]','[]');
INSERT INTO "tasks" VALUES(6,'HARB-6','HARB','Order new rope','','cancelled','2027-01-04T10:00:00.000Z','2027-01-04T10:00:00.000Z','owner',NULL,'normal',NULL,0,0,1,'[]',0,'[]','[]');
INSERT INTO "tasks" VALUES(7,'HARB-7','HARB','Find the harbor bell','','backlog','2027-01-04T10:00:00.000Z','2027-01-04T10:00:00.000Z','agent',1,'normal',NULL,0,0,1,'[]',0,'["map"]','[]');
INSERT INTO "tasks" VALUES(8,'HARB-8','HARB','Pick a color','','ready','2027-01-04T10:00:00.000Z','2027-01-04T10:00:00.000Z','owner',NULL,'normal',NULL,0,0,1,'[]',0,'[]','[]');
INSERT INTO "tasks" VALUES(9,'ANCH-1','ANCH','Coil the ropes','','ready','2027-01-04T10:00:00.000Z','2027-01-04T10:00:00.000Z','owner',NULL,'normal',NULL,0,0,1,'[]',0,'[]','[]');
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
INSERT INTO "time_entries" VALUES(2,'HARB-1','waiting',NULL,NULL,'2027-01-04T09:30:00.000Z',NULL);
INSERT INTO "time_entries" VALUES(3,'HARB-2','working',1,1,'2027-01-04T09:30:00.000Z','2027-01-04T10:00:00.000Z');
INSERT INTO "time_entries" VALUES(5,'HARB-8','waiting',NULL,NULL,'2027-01-04T10:00:00.000Z',NULL);
CREATE TABLE workspaces (
    number INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    position INTEGER NOT NULL,
    archived_at TEXT
  ) STRICT;
INSERT INTO "workspaces" VALUES(1,'General',1,NULL);
INSERT INTO "workspaces" VALUES(3,'Port',3,NULL);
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
INSERT INTO "sqlite_sequence" VALUES('time_entries',5);
INSERT INTO "sqlite_sequence" VALUES('workspaces',3);
INSERT INTO "sqlite_sequence" VALUES('deletions',5);
INSERT INTO "sqlite_sequence" VALUES('keys',3);
INSERT INTO "sqlite_sequence" VALUES('tasks',11);
INSERT INTO "sqlite_sequence" VALUES('moves',24);
INSERT INTO "sqlite_sequence" VALUES('questions',1);
INSERT INTO "sqlite_sequence" VALUES('comments',2);
COMMIT;
PRAGMA user_version = 8;
