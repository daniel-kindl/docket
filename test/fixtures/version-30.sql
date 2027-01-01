-- A database of version 30, written by the build of commit ee1d0e0, which was never released. All data
-- is invented.
BEGIN TRANSACTION;
CREATE TABLE settings (name TEXT PRIMARY KEY, value TEXT NOT NULL) STRICT;
INSERT INTO "settings" VALUES('password','75cd6a5a6474309119b3988ce35643ea:d354d18f61c610223aebad1409ef03e11d15cf9809c74781fc71d3e5d77ae12d');
INSERT INTO "settings" VALUES('version','{"version":"0.3.1","since":"2027-01-04T09:00:00.000Z"}');
CREATE TABLE login_failures (at TEXT NOT NULL) STRICT;
CREATE TABLE sessions (
    token_hash TEXT PRIMARY KEY,
    origin TEXT NOT NULL,
    used_at TEXT NOT NULL
  ) STRICT;
INSERT INTO "sessions" VALUES('9a56eecc3aeb580c3f68e98fb8e29a912aac39964b64296ae366ccdf43c996fd','http://127.0.0.1:29719','2027-01-04T09:23:00.000Z');
CREATE TABLE keys (
    number INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL UNIQUE COLLATE NOCASE,
    key_hash TEXT NOT NULL UNIQUE,
    created_at TEXT NOT NULL,
    revoked_at TEXT
  , used_at TEXT) STRICT;
INSERT INTO "keys" VALUES(1,'Claude','74314ab8449f70d4dde323a6688f021ea832a39691c21f5f5979da25e56f93de','2027-01-04T09:00:00.000Z',NULL,'2027-01-04T09:09:00.000Z');
INSERT INTO "keys" VALUES(2,'Codex','efcdb2ba1c156cb426270d3c2bd7fd479fea71ef4e7a88b2fcebcdecc179b97a','2027-01-04T09:00:00.000Z',NULL,'2027-01-04T09:19:00.000Z');
CREATE TABLE projects (
    key TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    last_number INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL
  , workspace INTEGER REFERENCES workspaces (number), position INTEGER NOT NULL DEFAULT 0, repository TEXT, description TEXT NOT NULL DEFAULT '', archived_at TEXT, actor TEXT NOT NULL DEFAULT 'owner', actor_key INTEGER REFERENCES keys (number), color INTEGER NOT NULL DEFAULT 1) STRICT;
INSERT INTO "projects" VALUES('HARB','Harbor',11,'2027-01-04T09:00:00.000Z',1,1,NULL,'',NULL,'owner',NULL,1);
INSERT INTO "projects" VALUES('FERR','Ferry',1,'2027-01-04T09:00:00.000Z',1,2,NULL,'',NULL,'owner',NULL,1);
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
  , priority TEXT NOT NULL DEFAULT 'normal', due TEXT, version INTEGER NOT NULL DEFAULT 1, checklist TEXT NOT NULL DEFAULT '[]', last_item INTEGER NOT NULL DEFAULT 0, labels TEXT NOT NULL DEFAULT '[]', links TEXT NOT NULL DEFAULT '[]', status INTEGER REFERENCES statuses (number), milestone INTEGER REFERENCES milestones (number), position INTEGER NOT NULL DEFAULT 0, for_owner INTEGER NOT NULL DEFAULT 0, waits INTEGER) STRICT;
INSERT INTO "tasks" VALUES(1,'HARB-1','HARB','In Backlog','','backlog','2027-01-04T09:02:00.000Z','2027-01-04T09:02:00.000Z','owner',NULL,'normal',NULL,1,'[]',0,'[]','[]',1,NULL,1,0,NULL);
INSERT INTO "tasks" VALUES(2,'HARB-2','HARB','Ready, first','','ready','2027-01-04T09:03:00.000Z','2027-01-04T09:03:00.000Z','owner',NULL,'normal',NULL,1,'[]',0,'[]','[]',2,NULL,4,0,NULL);
INSERT INTO "tasks" VALUES(3,'HARB-3','HARB','Ready in a second status','','ready','2027-01-04T09:04:00.000Z','2027-01-04T09:04:00.000Z','owner',NULL,'normal',NULL,1,'[]',0,'[]','[]',11,NULL,1,0,NULL);
INSERT INTO "tasks" VALUES(4,'HARB-4','HARB','At work','','active','2027-01-04T09:05:00.000Z','2027-01-04T09:05:00.000Z','owner',NULL,'normal',NULL,1,'[]',0,'[]','[]',3,NULL,1,0,NULL);
INSERT INTO "tasks" VALUES(5,'HARB-5','HARB','Waits for its merge','','active','2027-01-04T09:08:00.000Z','2027-01-04T09:08:00.000Z','owner',NULL,'normal',NULL,1,'[]',0,'[]','[]',3,NULL,2,0,8);
INSERT INTO "tasks" VALUES(6,'HARB-6','HARB','Finished','','completed','2027-01-04T09:11:00.000Z','2027-01-04T09:11:00.000Z','owner',NULL,'normal',NULL,1,'[]',0,'[]','[]',4,NULL,1,0,NULL);
INSERT INTO "tasks" VALUES(7,'HARB-7','HARB','Nobody should do it','','cancelled','2027-01-04T09:13:00.000Z','2027-01-04T09:13:00.000Z','owner',NULL,'normal',NULL,1,'[]',0,'[]','[]',5,NULL,2,0,NULL);
INSERT INTO "tasks" VALUES(8,'HARB-8','HARB','Waits for an answer','','backlog','2027-01-04T09:16:00.000Z','2027-01-04T09:15:00.000Z','owner',NULL,'normal',NULL,1,'[]',0,'[]','[]',1,NULL,2,0,NULL);
INSERT INTO "tasks" VALUES(9,'HARB-9','HARB','Reopened','','ready','2027-01-04T09:19:00.000Z','2027-01-04T09:18:00.000Z','owner',NULL,'normal',NULL,1,'[]',0,'[]','[]',2,NULL,2,0,NULL);
INSERT INTO "tasks" VALUES(10,'HARB-10','HARB','Moved and taken back','','ready','2027-01-04T09:21:00.000Z','2027-01-04T09:21:00.000Z','owner',NULL,'normal',NULL,1,'[]',0,'[]','[]',2,NULL,3,0,NULL);
INSERT INTO "tasks" VALUES(11,'HARB-11','HARB','Cancelled and taken back','','ready','2027-01-04T09:22:00.000Z','2027-01-04T09:22:00.000Z','owner',NULL,'normal',NULL,1,'[]',0,'[]','[]',2,NULL,5,0,NULL);
INSERT INTO "tasks" VALUES(12,'FERR-1','FERR','In another project','','ready','2027-01-04T09:23:00.000Z','2027-01-04T09:23:00.000Z','owner',NULL,'normal',NULL,1,'[]',0,'[]','[]',7,NULL,1,0,NULL);
CREATE TABLE claims (
    task TEXT NOT NULL REFERENCES tasks (id),
    number INTEGER NOT NULL,
    secret_hash TEXT NOT NULL UNIQUE,
    key INTEGER NOT NULL REFERENCES keys (number),
    started_at TEXT NOT NULL,
    ended_at TEXT, active_at TEXT NOT NULL DEFAULT '', end_reason TEXT, active_category TEXT NOT NULL DEFAULT 'active',
    PRIMARY KEY (task, number)
  ) STRICT;
INSERT INTO "claims" VALUES('HARB-4',1,'65f860839bb58c72e10c951fdc5b2e9662e34c2606145b06d61702a1e2a4f8e9',1,'2027-01-04T09:05:00.000Z',NULL,'2027-01-04T09:06:00.000Z',NULL,'ready');
INSERT INTO "claims" VALUES('HARB-5',1,'785aa90a75ed9caddb19e674b8ff89d2ffac39441d2f0a73462b8473d0cc4520',1,'2027-01-04T09:08:00.000Z','2027-01-04T09:09:00.000Z','2027-01-04T09:09:00.000Z','finished','ready');
INSERT INTO "claims" VALUES('HARB-8',1,'dbccd3551c3e2fb44bd6076df22aa61328a746b20f7f3ea6cdc28bfded9366f6',2,'2027-01-04T09:15:00.000Z','2027-01-04T09:16:00.000Z','2027-01-04T09:16:00.000Z','released','ready');
CREATE TABLE moves (
    row INTEGER PRIMARY KEY AUTOINCREMENT,
    task TEXT NOT NULL REFERENCES tasks (id),
    category TEXT NOT NULL,
    actor TEXT NOT NULL,
    key INTEGER REFERENCES keys (number),
    claim INTEGER,
    at TEXT NOT NULL
  , note TEXT NOT NULL DEFAULT '', undone INTEGER NOT NULL DEFAULT 0, waits INTEGER NOT NULL DEFAULT 0) STRICT;
INSERT INTO "moves" VALUES(1,'HARB-1','backlog','owner',NULL,NULL,'2027-01-04T09:02:00.000Z','',0,0);
INSERT INTO "moves" VALUES(2,'HARB-2','ready','owner',NULL,NULL,'2027-01-04T09:03:00.000Z','',0,0);
INSERT INTO "moves" VALUES(3,'HARB-3','ready','owner',NULL,NULL,'2027-01-04T09:04:00.000Z','',0,0);
INSERT INTO "moves" VALUES(4,'HARB-4','ready','owner',NULL,NULL,'2027-01-04T09:05:00.000Z','',0,0);
INSERT INTO "moves" VALUES(5,'HARB-4','active','agent',1,1,'2027-01-04T09:05:00.000Z','',0,0);
INSERT INTO "moves" VALUES(6,'HARB-5','ready','owner',NULL,NULL,'2027-01-04T09:08:00.000Z','',0,0);
INSERT INTO "moves" VALUES(7,'HARB-5','active','agent',1,1,'2027-01-04T09:08:00.000Z','',0,0);
INSERT INTO "moves" VALUES(8,'HARB-5','active','agent',1,1,'2027-01-04T09:09:00.000Z','',0,1);
INSERT INTO "moves" VALUES(9,'HARB-6','ready','owner',NULL,NULL,'2027-01-04T09:11:00.000Z','',0,0);
INSERT INTO "moves" VALUES(10,'HARB-6','completed','agent',2,NULL,'2027-01-04T09:11:00.000Z','',0,0);
INSERT INTO "moves" VALUES(11,'HARB-7','ready','owner',NULL,NULL,'2027-01-04T09:13:00.000Z','',0,0);
INSERT INTO "moves" VALUES(12,'HARB-7','cancelled','agent',2,NULL,'2027-01-04T09:13:00.000Z','No use',0,0);
INSERT INTO "moves" VALUES(13,'HARB-8','ready','owner',NULL,NULL,'2027-01-04T09:15:00.000Z','',0,0);
INSERT INTO "moves" VALUES(14,'HARB-8','active','agent',2,1,'2027-01-04T09:15:00.000Z','',0,0);
INSERT INTO "moves" VALUES(15,'HARB-8','backlog','agent',2,1,'2027-01-04T09:16:00.000Z','',0,0);
INSERT INTO "moves" VALUES(16,'HARB-9','ready','owner',NULL,NULL,'2027-01-04T09:18:00.000Z','',0,0);
INSERT INTO "moves" VALUES(17,'HARB-9','completed','agent',2,NULL,'2027-01-04T09:18:00.000Z','',0,0);
INSERT INTO "moves" VALUES(18,'HARB-9','ready','agent',2,NULL,'2027-01-04T09:19:00.000Z','It broke again',0,0);
INSERT INTO "moves" VALUES(19,'HARB-10','ready','owner',NULL,NULL,'2027-01-04T09:21:00.000Z','',0,0);
INSERT INTO "moves" VALUES(20,'HARB-10','completed','owner',NULL,NULL,'2027-01-04T09:21:00.000Z','',1,0);
INSERT INTO "moves" VALUES(21,'HARB-10','ready','owner',NULL,NULL,'2027-01-04T09:21:00.000Z','',2,0);
INSERT INTO "moves" VALUES(22,'HARB-11','ready','owner',NULL,NULL,'2027-01-04T09:22:00.000Z','',0,0);
INSERT INTO "moves" VALUES(23,'HARB-11','cancelled','owner',NULL,NULL,'2027-01-04T09:22:00.000Z','Wrong one',1,0);
INSERT INTO "moves" VALUES(24,'HARB-11','ready','owner',NULL,NULL,'2027-01-04T09:22:00.000Z','',2,0);
INSERT INTO "moves" VALUES(25,'FERR-1','ready','owner',NULL,NULL,'2027-01-04T09:23:00.000Z','',0,0);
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
INSERT INTO "changes" VALUES(1,'HARB-3','status','Ready','Marker soon','owner',NULL,NULL,'2027-01-04T09:04:00.000Z');
INSERT INTO "changes" VALUES(2,'HARB-5','pull_requests','','https://github.com/octo/harbor/pull/20','agent',1,1,'2027-01-04T09:09:00.000Z');
INSERT INTO "changes" VALUES(3,'HARB-2','position','1','4','owner',NULL,NULL,'2027-01-04T09:22:00.000Z');
CREATE TABLE requests (
    key INTEGER NOT NULL REFERENCES keys (number),
    tool TEXT NOT NULL,
    request_hash TEXT NOT NULL,
    input_hash TEXT NOT NULL,
    result TEXT NOT NULL,
    at TEXT NOT NULL,
    PRIMARY KEY (key, tool, request_hash)
  ) STRICT;
CREATE TABLE comments (
    number INTEGER PRIMARY KEY AUTOINCREMENT,
    task TEXT NOT NULL REFERENCES tasks (id),
    text TEXT NOT NULL,
    actor TEXT NOT NULL,
    key INTEGER REFERENCES keys (number),
    claim INTEGER,
    at TEXT NOT NULL
  ) STRICT;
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
CREATE TABLE pulls (
    number INTEGER PRIMARY KEY AUTOINCREMENT,
    address TEXT NOT NULL UNIQUE COLLATE NOCASE,
    title TEXT NOT NULL,
    state TEXT NOT NULL,
    head TEXT NOT NULL,
    checks TEXT NOT NULL
  , files INTEGER, added INTEGER, removed INTEGER) STRICT;
INSERT INTO "pulls" VALUES(1,'https://github.com/octo/harbor/pull/20','Paint the pier','open','1111111111111111111111111111111111111111','passing',1,1,0);
CREATE TABLE task_pulls (
    task TEXT NOT NULL REFERENCES tasks (id),
    pull INTEGER NOT NULL REFERENCES pulls (number),
    place INTEGER NOT NULL,
    PRIMARY KEY (task, pull)
  ) STRICT;
INSERT INTO "task_pulls" VALUES('HARB-5',1,0);
CREATE TABLE time_entries (
    number INTEGER PRIMARY KEY AUTOINCREMENT,
    task TEXT NOT NULL REFERENCES tasks (id),
    kind TEXT NOT NULL,
    key INTEGER REFERENCES keys (number),
    claim INTEGER,
    started_at TEXT NOT NULL,
    ended_at TEXT
  ) STRICT;
INSERT INTO "time_entries" VALUES(1,'HARB-4','working',1,1,'2027-01-04T09:05:00.000Z','2027-01-04T09:06:00.000Z');
INSERT INTO "time_entries" VALUES(2,'HARB-5','working',1,1,'2027-01-04T09:08:00.000Z','2027-01-04T09:09:00.000Z');
INSERT INTO "time_entries" VALUES(3,'HARB-8','working',2,1,'2027-01-04T09:15:00.000Z','2027-01-04T09:16:00.000Z');
INSERT INTO "time_entries" VALUES(4,'HARB-1','timer',NULL,NULL,'2027-01-04T09:22:00.000Z',NULL);
CREATE TABLE workspaces (
    number INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    position INTEGER NOT NULL,
    archived_at TEXT
  , actor TEXT NOT NULL DEFAULT 'owner', actor_key INTEGER REFERENCES keys (number)) STRICT;
INSERT INTO "workspaces" VALUES(1,'General',1,NULL,'system',NULL);
CREATE TABLE "deletions" (
    row INTEGER PRIMARY KEY AUTOINCREMENT,
    kind TEXT NOT NULL,
    project TEXT,
    actor TEXT NOT NULL,
    at TEXT NOT NULL,
    task TEXT REFERENCES tasks (id)
  ) STRICT;
CREATE TABLE deleted_keys (key_hash TEXT PRIMARY KEY) STRICT;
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
INSERT INTO "statuses" VALUES(4,'HARB','completed','Completed',1,'system',NULL);
INSERT INTO "statuses" VALUES(5,'HARB','cancelled','Cancelled',1,'system',NULL);
INSERT INTO "statuses" VALUES(6,'FERR','backlog','Backlog',1,'system',NULL);
INSERT INTO "statuses" VALUES(7,'FERR','ready','Ready',1,'system',NULL);
INSERT INTO "statuses" VALUES(8,'FERR','active','Active',1,'system',NULL);
INSERT INTO "statuses" VALUES(9,'FERR','completed','Completed',1,'system',NULL);
INSERT INTO "statuses" VALUES(10,'FERR','cancelled','Cancelled',1,'system',NULL);
INSERT INTO "statuses" VALUES(11,'HARB','ready','Marker soon',2,'owner',NULL);
CREATE VIRTUAL TABLE search USING fts5(
    text, task UNINDEXED, tokenize = 'unicode61 remove_diacritics 2'
  );
INSERT INTO search (search, rank) VALUES ('secure-delete', 1);
INSERT INTO "search" (rowid, text, task) VALUES(8,'In Backlog
',1);
INSERT INTO "search" (rowid, text, task) VALUES(16,'Ready, first
',2);
INSERT INTO "search" (rowid, text, task) VALUES(24,'Ready in a second status
',3);
INSERT INTO "search" (rowid, text, task) VALUES(32,'At work
',4);
INSERT INTO "search" (rowid, text, task) VALUES(40,'Waits for its merge
',5);
INSERT INTO "search" (rowid, text, task) VALUES(48,'Finished
',6);
INSERT INTO "search" (rowid, text, task) VALUES(56,'Nobody should do it
',7);
INSERT INTO "search" (rowid, text, task) VALUES(64,'Waits for an answer
',8);
INSERT INTO "search" (rowid, text, task) VALUES(72,'Reopened
',9);
INSERT INTO "search" (rowid, text, task) VALUES(80,'Moved and taken back
',10);
INSERT INTO "search" (rowid, text, task) VALUES(88,'Cancelled and taken back
',11);
INSERT INTO "search" (rowid, text, task) VALUES(96,'In another project
',12);
CREATE TABLE views (
    number INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    layout TEXT NOT NULL,
    scope TEXT NOT NULL,
    filter TEXT NOT NULL,
    sort TEXT,
    actor TEXT NOT NULL,
    actor_key INTEGER REFERENCES keys (number)
  , grouped_by TEXT) STRICT;
INSERT INTO "views" VALUES(1,'Marker view','list','"all"','{"text":"Marker filter"}',NULL,'agent',1,NULL);
CREATE TABLE ideas (
    number INTEGER PRIMARY KEY AUTOINCREMENT,
    text TEXT NOT NULL,
    links TEXT NOT NULL,
    version INTEGER NOT NULL,
    archived_at TEXT,
    actor TEXT NOT NULL,
    key INTEGER REFERENCES keys (number),
    claim INTEGER,
    created_at TEXT NOT NULL
  , request TEXT) STRICT;
CREATE TABLE idea_versions (
    idea INTEGER NOT NULL REFERENCES ideas (number),
    version INTEGER NOT NULL,
    text TEXT NOT NULL,
    links TEXT NOT NULL,
    actor TEXT NOT NULL,
    key INTEGER REFERENCES keys (number),
    claim INTEGER,
    at TEXT NOT NULL,
    PRIMARY KEY (idea, version)
  ) STRICT;
CREATE TABLE idea_tasks (
    idea INTEGER NOT NULL REFERENCES ideas (number),
    task TEXT NOT NULL REFERENCES tasks (id),
    actor TEXT NOT NULL,
    key INTEGER REFERENCES keys (number),
    claim INTEGER,
    at TEXT NOT NULL,
    PRIMARY KEY (idea, task)
  ) STRICT;
CREATE TABLE idea_files (
    number INTEGER PRIMARY KEY AUTOINCREMENT,
    idea INTEGER NOT NULL REFERENCES ideas (number),
    name TEXT NOT NULL,
    type TEXT NOT NULL,
    size INTEGER NOT NULL,
    width INTEGER,
    height INTEGER,
    preview INTEGER NOT NULL,
    actor TEXT NOT NULL,
    key INTEGER REFERENCES keys (number),
    claim INTEGER,
    at TEXT NOT NULL
  , request TEXT) STRICT;
CREATE TABLE idea_titles (
    number INTEGER PRIMARY KEY AUTOINCREMENT,
    idea INTEGER NOT NULL REFERENCES ideas (number),
    url TEXT NOT NULL,
    state TEXT NOT NULL CHECK (state IN ('waiting', 'done', 'failed')),
    title TEXT,
    at TEXT,
    UNIQUE (idea, url)
  ) STRICT;
CREATE TABLE "addresses" (
    token_hash TEXT PRIMARY KEY,
    key INTEGER NOT NULL REFERENCES keys (number),
    task TEXT REFERENCES tasks (id),
    idea INTEGER REFERENCES ideas (number),
    idea_file INTEGER REFERENCES idea_files (number),
    image INTEGER REFERENCES images (number),
    name TEXT,
    size INTEGER,
    claim INTEGER,
    at TEXT NOT NULL,
    CHECK ((task IS NOT NULL) + (idea IS NOT NULL) + (idea_file IS NOT NULL) <= 1),
    CHECK (image IS NULL OR task IS NOT NULL),
    CHECK (claim IS NULL OR task IS NOT NULL),
    -- An upload announces its file, and a download has one already.
    CHECK (iif(image IS NULL AND idea_file IS NULL,
      name IS NOT NULL AND size IS NOT NULL, name IS NULL AND size IS NULL))
  ) STRICT;
CREATE TABLE idea_tags (
    idea INTEGER NOT NULL REFERENCES ideas (number),
    tag TEXT NOT NULL,
    folded TEXT NOT NULL,
    actor TEXT NOT NULL,
    key INTEGER REFERENCES keys (number),
    at TEXT NOT NULL,
    PRIMARY KEY (idea, folded)
  ) STRICT;
CREATE TABLE idea_notes (
    number INTEGER PRIMARY KEY AUTOINCREMENT,
    idea INTEGER NOT NULL REFERENCES ideas (number),
    text TEXT NOT NULL,
    actor TEXT NOT NULL,
    key INTEGER REFERENCES keys (number),
    at TEXT NOT NULL
  ) STRICT;
CREATE TABLE idea_projects (
    idea INTEGER NOT NULL REFERENCES ideas (number),
    project TEXT NOT NULL REFERENCES projects (key),
    actor TEXT NOT NULL,
    key INTEGER REFERENCES keys (number),
    at TEXT NOT NULL,
    PRIMARY KEY (idea, project)
  ) STRICT;
CREATE TABLE idea_ideas (
    first INTEGER NOT NULL REFERENCES ideas (number),
    second INTEGER NOT NULL REFERENCES ideas (number),
    actor TEXT NOT NULL,
    key INTEGER REFERENCES keys (number),
    at TEXT NOT NULL,
    PRIMARY KEY (first, second),
    CHECK (first < second)
  ) STRICT;
CREATE VIRTUAL TABLE idea_search USING fts5(
    text, idea UNINDEXED, tokenize = 'unicode61 remove_diacritics 2'
  );
INSERT INTO idea_search (idea_search, rank) VALUES ('secure-delete', 1);
CREATE TABLE milestones (
    number INTEGER PRIMARY KEY AUTOINCREMENT,
    project TEXT NOT NULL REFERENCES projects (key),
    name TEXT NOT NULL,
    description TEXT NOT NULL,
    state TEXT NOT NULL CHECK (state IN ('open', 'reached')),
    target TEXT,
    horizon TEXT CHECK (horizon IN ('now', 'next', 'later')),
    actor TEXT NOT NULL,
    actor_key INTEGER REFERENCES keys (number),
    at TEXT NOT NULL,
    CHECK ((target IS NULL) <> (horizon IS NULL))
  ) STRICT;
CREATE VIRTUAL TABLE milestone_search USING fts5(
    text, tokenize = 'unicode61 remove_diacritics 2'
  );
INSERT INTO milestone_search (milestone_search, rank) VALUES ('secure-delete', 1);
CREATE TABLE "notes" (
    row INTEGER PRIMARY KEY AUTOINCREMENT,
    task TEXT NOT NULL REFERENCES tasks (id),
    kind TEXT NOT NULL,
    text TEXT NOT NULL,
    actor TEXT NOT NULL,
    key INTEGER REFERENCES keys (number),
    claim INTEGER,
    at TEXT NOT NULL
  ) STRICT;
INSERT INTO "notes" VALUES(1,'HARB-4','progress','Half of it','agent',1,1,'2027-01-04T09:06:00.000Z');
INSERT INTO "notes" VALUES(2,'HARB-5','finish','Painted it','agent',1,1,'2027-01-04T09:09:00.000Z');
INSERT INTO "notes" VALUES(3,'HARB-6','finish','It works','agent',2,NULL,'2027-01-04T09:11:00.000Z');
INSERT INTO "notes" VALUES(4,'HARB-8','release','Which color?','agent',2,1,'2027-01-04T09:16:00.000Z');
INSERT INTO "notes" VALUES(5,'HARB-9','finish','First try','agent',2,NULL,'2027-01-04T09:18:00.000Z');
DELETE FROM "sqlite_sequence";
INSERT INTO "sqlite_sequence" VALUES('time_entries',4);
INSERT INTO "sqlite_sequence" VALUES('workspaces',1);
INSERT INTO "sqlite_sequence" VALUES('deletions',0);
INSERT INTO "sqlite_sequence" VALUES('statuses',11);
INSERT INTO "sqlite_sequence" VALUES('idea_titles',0);
INSERT INTO "sqlite_sequence" VALUES('notes',5);
INSERT INTO "sqlite_sequence" VALUES('moves',25);
INSERT INTO "sqlite_sequence" VALUES('keys',2);
INSERT INTO "sqlite_sequence" VALUES('views',1);
INSERT INTO "sqlite_sequence" VALUES('tasks',12);
INSERT INTO "sqlite_sequence" VALUES('changes',3);
INSERT INTO "sqlite_sequence" VALUES('pulls',1);
CREATE INDEX tasks_by_category ON tasks (category, created_at, row);
CREATE INDEX tasks_by_project ON tasks (project);
CREATE UNIQUE INDEX one_claim ON claims (task) WHERE ended_at IS NULL;
CREATE INDEX moves_by_task ON moves (task, row);
CREATE INDEX blockers_by_blocker ON blockers (blocker);
CREATE INDEX changes_by_task ON changes (task, row);
CREATE INDEX comments_by_task ON comments (task, number);
CREATE INDEX images_by_task ON images (task, number);
CREATE INDEX task_pulls_by_pull ON task_pulls (pull);
CREATE INDEX time_entries_by_task ON time_entries (task, started_at);
CREATE INDEX time_entries_by_end ON time_entries (ended_at);
CREATE UNIQUE INDEX one_timer ON time_entries (kind) WHERE kind = 'timer' AND ended_at IS NULL;
CREATE INDEX statuses_by_project ON statuses (project, category, position);
CREATE INDEX tasks_by_status ON tasks (status);
CREATE TRIGGER search_new_task AFTER INSERT ON tasks BEGIN
    INSERT INTO search (rowid, text, task)
      VALUES (new.row * 8, new.title || char(10) || new.description, new.row);
  END;
CREATE TRIGGER search_task_text AFTER UPDATE OF title, description ON tasks
  WHEN old.title IS NOT new.title OR old.description IS NOT new.description BEGIN
    UPDATE search SET text = new.title || char(10) || new.description WHERE rowid = new.row * 8;
  END;
CREATE TRIGGER search_deleted_task AFTER DELETE ON tasks BEGIN
    DELETE FROM search WHERE rowid = old.row * 8;
  END;
CREATE TRIGGER search_new_comment AFTER INSERT ON comments BEGIN
    INSERT INTO search (rowid, text, task)
      VALUES (new.number * 8 + 1, new.text, (SELECT row FROM tasks WHERE id = new.task));
  END;
CREATE TRIGGER search_comment_text AFTER UPDATE OF text ON comments BEGIN
    UPDATE search SET text = new.text WHERE rowid = new.number * 8 + 1;
  END;
CREATE TRIGGER search_deleted_comment AFTER DELETE ON comments BEGIN
    DELETE FROM search WHERE rowid = old.number * 8 + 1;
  END;
CREATE TRIGGER search_new_image AFTER INSERT ON images BEGIN
    INSERT INTO search (rowid, text, task)
      VALUES (new.number * 8 + 2, new.name, (SELECT row FROM tasks WHERE id = new.task));
  END;
CREATE TRIGGER search_image_name AFTER UPDATE OF name ON images BEGIN
    UPDATE search SET text = new.name WHERE rowid = new.number * 8 + 2;
  END;
CREATE TRIGGER search_deleted_image AFTER DELETE ON images BEGIN
    DELETE FROM search WHERE rowid = old.number * 8 + 2;
  END;
CREATE INDEX idea_tasks_by_task ON idea_tasks (task, idea);
CREATE INDEX idea_files_by_idea ON idea_files (idea, number);
CREATE INDEX idea_titles_waiting ON idea_titles (number) WHERE state = 'waiting';
CREATE INDEX idea_notes_by_idea ON idea_notes (idea, number);
CREATE INDEX idea_projects_by_project ON idea_projects (project);
CREATE INDEX idea_ideas_by_second ON idea_ideas (second);
CREATE VIEW idea_words AS
    SELECT number AS idea, 0 AS kind, concat_ws(char(10), text,
      (SELECT group_concat(value ->> 'url', char(10)) FROM json_each(links))) AS words
    FROM ideas
    UNION ALL
    SELECT number, 1, concat_ws(char(10),
      (SELECT group_concat(title, char(10)) FROM idea_titles WHERE idea = ideas.number),
      (SELECT group_concat(name, char(10)) FROM idea_files WHERE idea = ideas.number),
      (SELECT group_concat(tag, char(10)) FROM idea_tags WHERE idea = ideas.number))
    FROM ideas;
CREATE TRIGGER idea_search_new_idea AFTER INSERT ON ideas BEGIN
    INSERT INTO idea_search (rowid, text, idea)
      SELECT idea * 4 + kind, words, idea FROM idea_words WHERE idea = new.number;
  END;
CREATE TRIGGER idea_search_idea_text AFTER UPDATE OF text, links ON ideas BEGIN
    UPDATE idea_search SET text = (SELECT words FROM idea_words WHERE idea = new.number AND kind = 0)
      WHERE rowid = new.number * 4;
  END;
CREATE TRIGGER idea_search_deleted_idea AFTER DELETE ON ideas BEGIN
    DELETE FROM idea_search WHERE rowid IN (old.number * 4, old.number * 4 + 1);
  END;
CREATE TRIGGER idea_search_new_title AFTER INSERT ON idea_titles
  WHEN new.title IS NOT NULL BEGIN
    UPDATE idea_search SET text = (SELECT words FROM idea_words WHERE idea = new.idea AND kind = 1)
      WHERE rowid = new.idea * 4 + 1;
  END;
CREATE TRIGGER idea_search_title AFTER UPDATE OF title ON idea_titles
  WHEN old.title IS NOT new.title BEGIN
    UPDATE idea_search SET text = (SELECT words FROM idea_words WHERE idea = new.idea AND kind = 1)
      WHERE rowid = new.idea * 4 + 1;
  END;
CREATE TRIGGER idea_search_deleted_title AFTER DELETE ON idea_titles
  WHEN old.title IS NOT NULL BEGIN
    UPDATE idea_search SET text = (SELECT words FROM idea_words WHERE idea = old.idea AND kind = 1)
      WHERE rowid = old.idea * 4 + 1;
  END;
CREATE TRIGGER idea_search_new_file AFTER INSERT ON idea_files BEGIN
    UPDATE idea_search SET text = (SELECT words FROM idea_words WHERE idea = new.idea AND kind = 1)
      WHERE rowid = new.idea * 4 + 1;
  END;
CREATE TRIGGER idea_search_file_name AFTER UPDATE OF name ON idea_files BEGIN
    UPDATE idea_search SET text = (SELECT words FROM idea_words WHERE idea = new.idea AND kind = 1)
      WHERE rowid = new.idea * 4 + 1;
  END;
CREATE TRIGGER idea_search_deleted_file AFTER DELETE ON idea_files BEGIN
    UPDATE idea_search SET text = (SELECT words FROM idea_words WHERE idea = old.idea AND kind = 1)
      WHERE rowid = old.idea * 4 + 1;
  END;
CREATE TRIGGER idea_search_new_tag AFTER INSERT ON idea_tags BEGIN
    UPDATE idea_search SET text = (SELECT words FROM idea_words WHERE idea = new.idea AND kind = 1)
      WHERE rowid = new.idea * 4 + 1;
  END;
CREATE TRIGGER idea_search_tag AFTER UPDATE OF tag ON idea_tags BEGIN
    UPDATE idea_search SET text = (SELECT words FROM idea_words WHERE idea = new.idea AND kind = 1)
      WHERE rowid = new.idea * 4 + 1;
  END;
CREATE TRIGGER idea_search_deleted_tag AFTER DELETE ON idea_tags BEGIN
    UPDATE idea_search SET text = (SELECT words FROM idea_words WHERE idea = old.idea AND kind = 1)
      WHERE rowid = old.idea * 4 + 1;
  END;
CREATE TRIGGER idea_search_new_note AFTER INSERT ON idea_notes BEGIN
    INSERT INTO idea_search (rowid, text, idea) VALUES (new.number * 4 + 2, new.text, new.idea);
  END;
CREATE TRIGGER idea_search_note_text AFTER UPDATE OF text ON idea_notes BEGIN
    UPDATE idea_search SET text = new.text WHERE rowid = new.number * 4 + 2;
  END;
CREATE TRIGGER idea_search_deleted_note AFTER DELETE ON idea_notes BEGIN
    DELETE FROM idea_search WHERE rowid = old.number * 4 + 2;
  END;
CREATE INDEX milestones_by_project ON milestones (project);
CREATE INDEX tasks_by_milestone ON tasks (milestone, category);
CREATE TRIGGER milestone_search_new AFTER INSERT ON milestones BEGIN
    INSERT INTO milestone_search (rowid, text)
      VALUES (new.number, new.name || char(10) || new.description);
  END;
CREATE TRIGGER milestone_search_text AFTER UPDATE OF name, description ON milestones
  WHEN old.name IS NOT new.name OR old.description IS NOT new.description BEGIN
    UPDATE milestone_search SET text = new.name || char(10) || new.description
      WHERE rowid = new.number;
  END;
CREATE TRIGGER milestone_search_deleted AFTER DELETE ON milestones BEGIN
    DELETE FROM milestone_search WHERE rowid = old.number;
  END;
CREATE INDEX tasks_by_due ON tasks (due) WHERE due IS NOT NULL;
CREATE INDEX tasks_by_completion ON tasks (category, since);
CREATE UNIQUE INDEX ideas_by_request ON ideas (request) WHERE request IS NOT NULL;
CREATE UNIQUE INDEX idea_files_by_request ON idea_files (request) WHERE request IS NOT NULL;
CREATE INDEX notes_by_task ON notes (task, row);
COMMIT;
PRAGMA user_version = 30;
