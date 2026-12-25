-- A database of version 4, written by the build of commit e425561. All data is invented.
BEGIN TRANSACTION;
CREATE TABLE blockers (
    task TEXT NOT NULL REFERENCES tasks (id),
    blocker TEXT NOT NULL REFERENCES tasks (id),
    PRIMARY KEY (task, blocker)
  ) STRICT;
INSERT INTO "blockers" VALUES('HARB-4','HARB-2');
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
INSERT INTO "changes" VALUES(1,'HARB-1','description','Text','By the agent','agent',1,1,'2027-01-04T09:01:00.000Z');
INSERT INTO "changes" VALUES(2,'HARB-4','checklist','','[x] One
[ ] Two','owner',NULL,NULL,'2027-01-04T09:11:00.000Z');
INSERT INTO "changes" VALUES(3,'HARB-4','labels','','map','owner',NULL,NULL,'2027-01-04T09:11:00.000Z');
INSERT INTO "changes" VALUES(4,'HARB-4','links','','https://example.com','owner',NULL,NULL,'2027-01-04T09:11:00.000Z');
INSERT INTO "changes" VALUES(5,'HARB-4','blocked_by','','HARB-2','owner',NULL,NULL,'2027-01-04T09:11:00.000Z');
CREATE TABLE claims (
    task TEXT NOT NULL REFERENCES tasks (id),
    number INTEGER NOT NULL,
    secret_hash TEXT NOT NULL UNIQUE,
    key INTEGER NOT NULL REFERENCES keys (number),
    started_at TEXT NOT NULL,
    ended_at TEXT, active_at TEXT NOT NULL DEFAULT '', end_reason TEXT,
    PRIMARY KEY (task, number)
  ) STRICT;
INSERT INTO "claims" VALUES('HARB-1',1,'b5d62881fb4f295dec76c273520cbda851e82d2349554de036aac497fe0f2323',1,'2027-01-04T09:00:00.000Z','2027-01-04T09:04:00.000Z','2027-01-04T09:03:00.000Z','moved');
INSERT INTO "claims" VALUES('HARB-2',1,'d5be5a6fca0239ef2012fc26d3c444276510f728cc04dcb1163ded9993c529ac',1,'2027-01-04T09:05:00.000Z','2027-01-04T09:08:00.000Z','2027-01-04T09:07:00.000Z','moved');
CREATE TABLE deletions (
    row INTEGER PRIMARY KEY AUTOINCREMENT,
    kind TEXT NOT NULL,
    project TEXT NOT NULL REFERENCES projects (key),
    actor TEXT NOT NULL,
    at TEXT NOT NULL
  ) STRICT;
INSERT INTO "deletions" VALUES(1,'task','HARB','owner','2027-01-04T09:12:00.000Z');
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
INSERT INTO "handovers" VALUES('HARB-1',1,'It works.','Open it.',1,1,'2027-01-04T09:04:00.000Z');
INSERT INTO "handovers" VALUES('HARB-2',1,'It works.','Open it.',1,1,'2027-01-04T09:08:00.000Z');
CREATE TABLE keys (
    number INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL UNIQUE COLLATE NOCASE,
    key_hash TEXT NOT NULL UNIQUE,
    created_at TEXT NOT NULL,
    revoked_at TEXT
  ) STRICT;
INSERT INTO "keys" VALUES(1,'Claude','c3f5f4ae30d0def4d8f4cec581ed636bcd00e186d5ef65f599e1ae59cf1916aa','2027-01-04T09:00:00.000Z',NULL);
INSERT INTO "keys" VALUES(2,'Codex','5a5ef46d8c1d6f21d8c9e178e8f1a2cf1b379e2d110e025419eed56fa811c908','2027-01-04T09:00:00.000Z',NULL);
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
INSERT INTO "moves" VALUES(3,'HARB-1','review','agent',1,1,'2027-01-04T09:02:00.000Z','',1);
INSERT INTO "moves" VALUES(4,'HARB-1','done','agent',1,1,'2027-01-04T09:04:00.000Z','',NULL);
INSERT INTO "moves" VALUES(5,'HARB-2','ready','owner',NULL,NULL,'2027-01-04T09:05:00.000Z','',NULL);
INSERT INTO "moves" VALUES(6,'HARB-2','active','agent',1,1,'2027-01-04T09:05:00.000Z','',NULL);
INSERT INTO "moves" VALUES(7,'HARB-2','review','agent',1,1,'2027-01-04T09:06:00.000Z','',1);
INSERT INTO "moves" VALUES(8,'HARB-2','done','agent',1,1,'2027-01-04T09:08:00.000Z','',NULL);
INSERT INTO "moves" VALUES(9,'HARB-2','completed','owner',NULL,NULL,'2027-01-04T09:09:00.000Z','',NULL);
INSERT INTO "moves" VALUES(10,'HARB-3','backlog','agent',1,NULL,'2027-01-04T09:10:00.000Z','',NULL);
INSERT INTO "moves" VALUES(11,'HARB-3','cancelled','agent',1,NULL,'2027-01-04T09:10:00.000Z','No use',NULL);
INSERT INTO "moves" VALUES(12,'HARB-4','ready','owner',NULL,NULL,'2027-01-04T09:11:00.000Z','',NULL);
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
INSERT INTO "requests" VALUES(1,'create_tasks','454349e422f05297191ead13e21d3db520e5abef52055e4964b82fb213f593a1','917554089d25732a1ead1357b35f8164fc0d9dcf049b38138fb9d9432bbf3248','{"tasks":[{"id":"HARB-3","ref":"a","category":"backlog"}],"next":"The tasks wait in Backlog. Call move_task to make one Ready."}','2027-01-04T09:10:00.000Z');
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
INSERT INTO "reviews" VALUES('HARB-1',1,'R','approve','[]',2,'2027-01-04T09:03:00.000Z');
INSERT INTO "reviews" VALUES('HARB-2',1,'R','approve','[]',2,'2027-01-04T09:07:00.000Z');
CREATE TABLE sessions (
    token_hash TEXT PRIMARY KEY,
    origin TEXT NOT NULL,
    used_at TEXT NOT NULL
  ) STRICT;
CREATE TABLE settings (name TEXT PRIMARY KEY, value TEXT NOT NULL) STRICT;
INSERT INTO "settings" VALUES('password','812f81adb397ab61463d2c9d08ad61ff:c871d6f83bc4b5ec1b1a0a284b8fe708fc800102dfffa833035b9eb74d8deb42');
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
INSERT INTO "submissions" VALUES('HARB-2',1,'r1','',1,1,'2027-01-04T09:06:00.000Z');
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
INSERT INTO "tasks" VALUES(1,'HARB-1','HARB','Done, changed by an agent','By the agent','done','2027-01-04T09:04:00.000Z','2027-01-04T09:00:00.000Z','owner',NULL,'normal',NULL,0,0,2,'[]',0,'[]','[]');
INSERT INTO "tasks" VALUES(2,'HARB-2','HARB','Completed, unchanged','Text','completed','2027-01-04T09:09:00.000Z','2027-01-04T09:05:00.000Z','owner',NULL,'normal',NULL,0,0,1,'[]',0,'[]','[]');
INSERT INTO "tasks" VALUES(3,'HARB-3','HARB','Cancelled','','cancelled','2027-01-04T09:10:00.000Z','2027-01-04T09:10:00.000Z','agent',1,'normal',NULL,0,0,1,'[]',0,'[]','[]');
INSERT INTO "tasks" VALUES(4,'HARB-4','HARB','Is Ready','Text','ready','2027-01-04T09:11:00.000Z','2027-01-04T09:11:00.000Z','owner',NULL,'normal',NULL,0,0,2,'[{"id":1,"text":"One","done":true},{"id":2,"text":"Two","done":false}]',2,'["map"]','[{"url":"https://example.com","label":""}]');
CREATE INDEX tasks_by_category ON tasks (category, created_at, row);
CREATE INDEX tasks_by_project ON tasks (project);
CREATE UNIQUE INDEX one_claim ON claims (task) WHERE ended_at IS NULL;
CREATE INDEX moves_by_task ON moves (task, row);
CREATE INDEX notes_by_task ON notes (task, row);
CREATE UNIQUE INDEX one_question ON questions (task) WHERE ended_at IS NULL;
CREATE INDEX blockers_by_blocker ON blockers (blocker);
CREATE INDEX changes_by_task ON changes (task, row);
DELETE FROM "sqlite_sequence";
INSERT INTO "sqlite_sequence" VALUES('keys',2);
INSERT INTO "sqlite_sequence" VALUES('tasks',5);
INSERT INTO "sqlite_sequence" VALUES('moves',13);
INSERT INTO "sqlite_sequence" VALUES('changes',5);
INSERT INTO "sqlite_sequence" VALUES('deletions',1);
COMMIT;
PRAGMA user_version = 4;
