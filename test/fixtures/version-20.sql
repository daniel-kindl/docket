-- A database of version 20, written by the build of commit 3d48c4c. All data is invented.
BEGIN TRANSACTION;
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
INSERT INTO "changes" VALUES(1,'HARB-1','milestone','','1','agent',1,1,'2027-01-04T09:50:00.000Z');
CREATE TABLE claims (
    task TEXT NOT NULL REFERENCES tasks (id),
    number INTEGER NOT NULL,
    secret_hash TEXT NOT NULL UNIQUE,
    key INTEGER NOT NULL REFERENCES keys (number),
    started_at TEXT NOT NULL,
    ended_at TEXT, active_at TEXT NOT NULL DEFAULT '', end_reason TEXT, active_category TEXT NOT NULL DEFAULT 'active',
    PRIMARY KEY (task, number)
  ) STRICT;
INSERT INTO "claims" VALUES('HARB-1',1,'b50ad5506d534a4d728c2bf22406c3ac7e5fd64148aa69797d93bc18ca7f7f9d',1,'2027-01-04T09:00:00.000Z',NULL,'2027-01-04T09:50:00.000Z',NULL,'active');
CREATE TABLE comments (
    number INTEGER PRIMARY KEY AUTOINCREMENT,
    task TEXT NOT NULL REFERENCES tasks (id),
    text TEXT NOT NULL,
    actor TEXT NOT NULL,
    key INTEGER REFERENCES keys (number),
    claim INTEGER,
    at TEXT NOT NULL
  ) STRICT;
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
CREATE TABLE idea_tags (
    idea INTEGER NOT NULL REFERENCES ideas (number),
    tag TEXT NOT NULL,
    folded TEXT NOT NULL,
    actor TEXT NOT NULL,
    key INTEGER REFERENCES keys (number),
    at TEXT NOT NULL,
    PRIMARY KEY (idea, folded)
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
CREATE TABLE idea_titles (
    number INTEGER PRIMARY KEY AUTOINCREMENT,
    idea INTEGER NOT NULL REFERENCES ideas (number),
    url TEXT NOT NULL,
    state TEXT NOT NULL CHECK (state IN ('waiting', 'done', 'failed')),
    title TEXT,
    at TEXT,
    UNIQUE (idea, url)
  ) STRICT;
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
CREATE TABLE keys (
    number INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL UNIQUE COLLATE NOCASE,
    key_hash TEXT NOT NULL UNIQUE,
    created_at TEXT NOT NULL,
    revoked_at TEXT
  ) STRICT;
INSERT INTO "keys" VALUES(1,'Claude','97ae2e94b71c0c763621c54448a4500f69251efc21053a119f3a1c4f47339524','2027-01-04T09:00:00.000Z',NULL);
CREATE TABLE login_failures (at TEXT NOT NULL) STRICT;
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
INSERT INTO "milestones" VALUES(1,'HARB','Pier','','open','2027-03-15',NULL,'agent',1,'2027-01-04T09:50:00.000Z');
INSERT INTO "milestones" VALUES(2,'ANCH','Chain','','open',NULL,'now','agent',1,'2027-01-04T09:50:00.000Z');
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
INSERT INTO "moves" VALUES(3,'ANCH-1','ready','owner',NULL,NULL,'2027-01-04T09:00:00.000Z','',NULL);
INSERT INTO "moves" VALUES(4,'ANCH-2','ready','owner',NULL,NULL,'2027-01-04T09:00:00.000Z','',NULL);
INSERT INTO "moves" VALUES(5,'HARB-1','active','agent',1,1,'2027-01-04T09:00:00.000Z','',NULL);
INSERT INTO "moves" VALUES(6,'ANCH-2','completed','owner',NULL,NULL,'2027-01-04T09:50:00.000Z','',NULL);
INSERT INTO "moves" VALUES(7,'ANCH-1','cancelled','owner',NULL,NULL,'2027-01-04T09:50:00.000Z','',NULL);
CREATE TABLE notes (
    row INTEGER PRIMARY KEY AUTOINCREMENT,
    task TEXT NOT NULL REFERENCES tasks (id),
    kind TEXT NOT NULL,
    text TEXT NOT NULL,
    key INTEGER NOT NULL REFERENCES keys (number),
    claim INTEGER NOT NULL,
    at TEXT NOT NULL
  ) STRICT;
INSERT INTO "notes" VALUES(1,'HARB-1','progress','Half of it.',1,1,'2027-01-04T09:30:00.000Z');
CREATE TABLE projects (
    key TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    last_number INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL
  , workspace INTEGER REFERENCES workspaces (number), position INTEGER NOT NULL DEFAULT 0, repository TEXT, description TEXT NOT NULL DEFAULT '', archived_at TEXT, agents_complete INTEGER NOT NULL DEFAULT 0, actor TEXT NOT NULL DEFAULT 'owner', actor_key INTEGER REFERENCES keys (number)) STRICT;
INSERT INTO "projects" VALUES('HARB','Harbor',2,'2027-01-04T09:00:00.000Z',1,1,NULL,'',NULL,0,'owner',NULL);
INSERT INTO "projects" VALUES('ANCH','Anchor',2,'2027-01-04T09:00:00.000Z',1,2,NULL,'',NULL,0,'owner',NULL);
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
CREATE TABLE sessions (
    token_hash TEXT PRIMARY KEY,
    origin TEXT NOT NULL,
    used_at TEXT NOT NULL
  ) STRICT;
INSERT INTO "sessions" VALUES('d41fbfcacfbabb99ea23637bc3422e3f5d2226edc7fe5fb463acdd93f71eac20','http://127.0.0.1:29585','2027-01-04T09:50:00.000Z');
CREATE TABLE settings (name TEXT PRIMARY KEY, value TEXT NOT NULL) STRICT;
INSERT INTO "settings" VALUES('password','43126fef174c1aba72ccc42f0fdb6884:77b4237527670f657374fa6342b0ff95081be6e4d9bb9e2c51c846de21ae4da0');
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
INSERT INTO "statuses" VALUES(9,'ANCH','ready','Ready',1,'system',NULL);
INSERT INTO "statuses" VALUES(10,'ANCH','active','Active',1,'system',NULL);
INSERT INTO "statuses" VALUES(11,'ANCH','review','Review',1,'system',NULL);
INSERT INTO "statuses" VALUES(12,'ANCH','done','Done',1,'system',NULL);
INSERT INTO "statuses" VALUES(13,'ANCH','completed','Completed',1,'system',NULL);
INSERT INTO "statuses" VALUES(14,'ANCH','cancelled','Cancelled',1,'system',NULL);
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
  , priority TEXT NOT NULL DEFAULT 'normal', due TEXT, returned INTEGER NOT NULL DEFAULT 0, failed_reviews INTEGER NOT NULL DEFAULT 0, version INTEGER NOT NULL DEFAULT 1, checklist TEXT NOT NULL DEFAULT '[]', last_item INTEGER NOT NULL DEFAULT 0, labels TEXT NOT NULL DEFAULT '[]', links TEXT NOT NULL DEFAULT '[]', status INTEGER REFERENCES statuses (number), milestone INTEGER REFERENCES milestones (number)) STRICT;
INSERT INTO "tasks" VALUES(1,'HARB-1','HARB','Paint the pier sign','Invented.','active','2027-01-04T09:00:00.000Z','2027-01-04T09:00:00.000Z','owner',NULL,'high','2027-01-08',0,0,1,'[]',0,'[]','[]',3,1);
INSERT INTO "tasks" VALUES(2,'HARB-2','HARB','Count the buoys','','ready','2027-01-04T09:00:00.000Z','2027-01-04T09:00:00.000Z','owner',NULL,'normal','2027-01-02',0,0,1,'[]',0,'[]','[]',2,NULL);
INSERT INTO "tasks" VALUES(3,'ANCH-1','ANCH','Lift the anchor chain','','cancelled','2027-01-04T09:50:00.000Z','2027-01-04T09:00:00.000Z','owner',NULL,'normal','2027-02-01',0,0,1,'[]',0,'[]','[]',14,NULL);
INSERT INTO "tasks" VALUES(4,'ANCH-2','ANCH','Sweep the old quay','','completed','2027-01-04T09:50:00.000Z','2027-01-04T09:00:00.000Z','owner',NULL,'normal',NULL,0,0,1,'[]',0,'[]','[]',13,NULL);
CREATE TABLE time_entries (
    number INTEGER PRIMARY KEY AUTOINCREMENT,
    task TEXT NOT NULL REFERENCES tasks (id),
    kind TEXT NOT NULL,
    key INTEGER REFERENCES keys (number),
    claim INTEGER,
    started_at TEXT NOT NULL,
    ended_at TEXT
  ) STRICT;
INSERT INTO "time_entries" VALUES(1,'HARB-1','working',1,1,'2027-01-04T09:00:00.000Z','2027-01-04T09:50:00.000Z');
INSERT INTO "time_entries" VALUES(2,'HARB-2','timer',NULL,NULL,'2027-01-04T09:30:00.000Z','2027-01-04T09:50:00.000Z');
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
INSERT INTO "views" VALUES(1,'Plan','roadmap','"all"','{}',NULL,'agent',1,NULL);
INSERT INTO "views" VALUES(2,'Open','list','{"projects":["HARB"]}','{}',NULL,'agent',1,NULL);
CREATE TABLE workspaces (
    number INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    position INTEGER NOT NULL,
    archived_at TEXT
  , actor TEXT NOT NULL DEFAULT 'owner', actor_key INTEGER REFERENCES keys (number)) STRICT;
INSERT INTO "workspaces" VALUES(1,'General',1,NULL,'system',NULL);
INSERT INTO "idea_files" VALUES(1,2,'clock.png','image/png',110,20,20,1,'owner',NULL,NULL,'2027-01-05T09:00:00.000Z');
INSERT INTO "idea_titles" VALUES(1,1,'https://example.com/clock','failed',NULL,'2027-01-05T09:00:00.000Z');
INSERT INTO "ideas" VALUES(1,'Tide clocks','[{"url":"https://example.com/clock","label":""}]',1,NULL,'owner',NULL,NULL,'2027-01-05T09:00:00.000Z');
INSERT INTO "ideas" VALUES(2,'','[]',1,NULL,'owner',NULL,NULL,'2027-01-05T09:00:00.000Z');
CREATE VIRTUAL TABLE idea_search USING fts5(
    text, idea UNINDEXED, tokenize = 'unicode61 remove_diacritics 2'
  );
INSERT INTO idea_search (idea_search, rank) VALUES ('secure-delete', 1);
CREATE VIRTUAL TABLE milestone_search USING fts5(
    text, tokenize = 'unicode61 remove_diacritics 2'
  );
INSERT INTO milestone_search (milestone_search, rank) VALUES ('secure-delete', 1);
INSERT INTO milestone_search (rowid, text) VALUES(1,'Pier
');
INSERT INTO milestone_search (rowid, text) VALUES(2,'Chain
');
CREATE VIRTUAL TABLE search USING fts5(
    text, task UNINDEXED, tokenize = 'unicode61 remove_diacritics 2'
  );
INSERT INTO search (search, rank) VALUES ('secure-delete', 1);
INSERT INTO search (rowid, text, task) VALUES(8,'Paint the pier sign
Invented.',1);
INSERT INTO search (rowid, text, task) VALUES(16,'Count the buoys
',2);
INSERT INTO search (rowid, text, task) VALUES(24,'Lift the anchor chain
',3);
INSERT INTO search (rowid, text, task) VALUES(32,'Sweep the old quay
',4);
INSERT INTO "idea_search" (text, idea) VALUES('Tide clocks
https://example.com/clock',1);
INSERT INTO "idea_search" (text, idea) VALUES('',1);
INSERT INTO "idea_search" (text, idea) VALUES('',2);
INSERT INTO "idea_search" (text, idea) VALUES('clock.png',2);
DELETE FROM "sqlite_sequence";
INSERT INTO "sqlite_sequence" VALUES('ideas',2);
INSERT INTO "sqlite_sequence" VALUES('idea_files',1);
INSERT INTO "sqlite_sequence" VALUES('time_entries',2);
INSERT INTO "sqlite_sequence" VALUES('workspaces',1);
INSERT INTO "sqlite_sequence" VALUES('deletions',0);
INSERT INTO "sqlite_sequence" VALUES('statuses',14);
INSERT INTO "sqlite_sequence" VALUES('idea_titles',1);
INSERT INTO "sqlite_sequence" VALUES('keys',1);
INSERT INTO "sqlite_sequence" VALUES('tasks',4);
INSERT INTO "sqlite_sequence" VALUES('moves',7);
INSERT INTO "sqlite_sequence" VALUES('notes',1);
INSERT INTO "sqlite_sequence" VALUES('milestones',2);
INSERT INTO "sqlite_sequence" VALUES('changes',1);
INSERT INTO "sqlite_sequence" VALUES('views',2);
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
CREATE INDEX blockers_by_blocker ON blockers (blocker);
CREATE INDEX changes_by_task ON changes (task, row);
CREATE INDEX comments_by_task ON comments (task, number);
CREATE INDEX idea_files_by_idea ON idea_files (idea, number);
CREATE INDEX idea_ideas_by_second ON idea_ideas (second);
CREATE INDEX idea_notes_by_idea ON idea_notes (idea, number);
CREATE INDEX idea_projects_by_project ON idea_projects (project);
CREATE INDEX idea_tasks_by_task ON idea_tasks (task, idea);
CREATE INDEX idea_titles_waiting ON idea_titles (number) WHERE state = 'waiting';
CREATE INDEX images_by_task ON images (task, number);
CREATE INDEX milestones_by_project ON milestones (project);
CREATE INDEX moves_by_task ON moves (task, row);
CREATE INDEX notes_by_task ON notes (task, row);
CREATE UNIQUE INDEX one_claim ON claims (task) WHERE ended_at IS NULL;
CREATE UNIQUE INDEX one_question ON questions (task) WHERE ended_at IS NULL;
CREATE UNIQUE INDEX one_timer ON time_entries (kind) WHERE kind = 'timer' AND ended_at IS NULL;
CREATE UNIQUE INDEX one_waiting ON time_entries (task) WHERE kind = 'waiting' AND ended_at IS NULL;
CREATE INDEX statuses_by_project ON statuses (project, category, position);
CREATE INDEX submission_pulls_by_pull ON submission_pulls (pull);
CREATE INDEX task_pulls_by_pull ON task_pulls (pull);
CREATE INDEX tasks_by_category ON tasks (category, created_at, row);
CREATE INDEX tasks_by_milestone ON tasks (milestone, category);
CREATE INDEX tasks_by_project ON tasks (project);
CREATE INDEX tasks_by_status ON tasks (status);
CREATE INDEX time_entries_by_end ON time_entries (ended_at);
CREATE INDEX time_entries_by_task ON time_entries (task, started_at);
CREATE TRIGGER idea_search_deleted_file AFTER DELETE ON idea_files BEGIN
    UPDATE idea_search SET text = (SELECT words FROM idea_words WHERE idea = old.idea AND kind = 1)
      WHERE rowid = old.idea * 4 + 1;
  END;
CREATE TRIGGER idea_search_deleted_idea AFTER DELETE ON ideas BEGIN
    DELETE FROM idea_search WHERE rowid IN (old.number * 4, old.number * 4 + 1);
  END;
CREATE TRIGGER idea_search_deleted_note AFTER DELETE ON idea_notes BEGIN
    DELETE FROM idea_search WHERE rowid = old.number * 4 + 2;
  END;
CREATE TRIGGER idea_search_deleted_tag AFTER DELETE ON idea_tags BEGIN
    UPDATE idea_search SET text = (SELECT words FROM idea_words WHERE idea = old.idea AND kind = 1)
      WHERE rowid = old.idea * 4 + 1;
  END;
CREATE TRIGGER idea_search_deleted_title AFTER DELETE ON idea_titles
  WHEN old.title IS NOT NULL BEGIN
    UPDATE idea_search SET text = (SELECT words FROM idea_words WHERE idea = old.idea AND kind = 1)
      WHERE rowid = old.idea * 4 + 1;
  END;
CREATE TRIGGER idea_search_file_name AFTER UPDATE OF name ON idea_files BEGIN
    UPDATE idea_search SET text = (SELECT words FROM idea_words WHERE idea = new.idea AND kind = 1)
      WHERE rowid = new.idea * 4 + 1;
  END;
CREATE TRIGGER idea_search_idea_text AFTER UPDATE OF text, links ON ideas BEGIN
    UPDATE idea_search SET text = (SELECT words FROM idea_words WHERE idea = new.number AND kind = 0)
      WHERE rowid = new.number * 4;
  END;
CREATE TRIGGER idea_search_new_file AFTER INSERT ON idea_files BEGIN
    UPDATE idea_search SET text = (SELECT words FROM idea_words WHERE idea = new.idea AND kind = 1)
      WHERE rowid = new.idea * 4 + 1;
  END;
CREATE TRIGGER idea_search_new_idea AFTER INSERT ON ideas BEGIN
    INSERT INTO idea_search (rowid, text, idea)
      SELECT idea * 4 + kind, words, idea FROM idea_words WHERE idea = new.number;
  END;
CREATE TRIGGER idea_search_new_note AFTER INSERT ON idea_notes BEGIN
    INSERT INTO idea_search (rowid, text, idea) VALUES (new.number * 4 + 2, new.text, new.idea);
  END;
CREATE TRIGGER idea_search_new_tag AFTER INSERT ON idea_tags BEGIN
    UPDATE idea_search SET text = (SELECT words FROM idea_words WHERE idea = new.idea AND kind = 1)
      WHERE rowid = new.idea * 4 + 1;
  END;
CREATE TRIGGER idea_search_new_title AFTER INSERT ON idea_titles
  WHEN new.title IS NOT NULL BEGIN
    UPDATE idea_search SET text = (SELECT words FROM idea_words WHERE idea = new.idea AND kind = 1)
      WHERE rowid = new.idea * 4 + 1;
  END;
CREATE TRIGGER idea_search_note_text AFTER UPDATE OF text ON idea_notes BEGIN
    UPDATE idea_search SET text = new.text WHERE rowid = new.number * 4 + 2;
  END;
CREATE TRIGGER idea_search_tag AFTER UPDATE OF tag ON idea_tags BEGIN
    UPDATE idea_search SET text = (SELECT words FROM idea_words WHERE idea = new.idea AND kind = 1)
      WHERE rowid = new.idea * 4 + 1;
  END;
CREATE TRIGGER idea_search_title AFTER UPDATE OF title ON idea_titles
  WHEN old.title IS NOT new.title BEGIN
    UPDATE idea_search SET text = (SELECT words FROM idea_words WHERE idea = new.idea AND kind = 1)
      WHERE rowid = new.idea * 4 + 1;
  END;
CREATE TRIGGER milestone_search_deleted AFTER DELETE ON milestones BEGIN
    DELETE FROM milestone_search WHERE rowid = old.number;
  END;
CREATE TRIGGER milestone_search_new AFTER INSERT ON milestones BEGIN
    INSERT INTO milestone_search (rowid, text)
      VALUES (new.number, new.name || char(10) || new.description);
  END;
CREATE TRIGGER milestone_search_text AFTER UPDATE OF name, description ON milestones
  WHEN old.name IS NOT new.name OR old.description IS NOT new.description BEGIN
    UPDATE milestone_search SET text = new.name || char(10) || new.description
      WHERE rowid = new.number;
  END;
CREATE TRIGGER search_comment_text AFTER UPDATE OF text ON comments BEGIN
    UPDATE search SET text = new.text WHERE rowid = new.number * 8 + 1;
  END;
CREATE TRIGGER search_deleted_comment AFTER DELETE ON comments BEGIN
    DELETE FROM search WHERE rowid = old.number * 8 + 1;
  END;
CREATE TRIGGER search_deleted_image AFTER DELETE ON images BEGIN
    DELETE FROM search WHERE rowid = old.number * 8 + 2;
  END;
CREATE TRIGGER search_deleted_task AFTER DELETE ON tasks BEGIN
    DELETE FROM search WHERE rowid = old.row * 8;
  END;
CREATE TRIGGER search_image_name AFTER UPDATE OF name ON images BEGIN
    UPDATE search SET text = new.name WHERE rowid = new.number * 8 + 2;
  END;
CREATE TRIGGER search_new_comment AFTER INSERT ON comments BEGIN
    INSERT INTO search (rowid, text, task)
      VALUES (new.number * 8 + 1, new.text, (SELECT row FROM tasks WHERE id = new.task));
  END;
CREATE TRIGGER search_new_image AFTER INSERT ON images BEGIN
    INSERT INTO search (rowid, text, task)
      VALUES (new.number * 8 + 2, new.name, (SELECT row FROM tasks WHERE id = new.task));
  END;
CREATE TRIGGER search_new_task AFTER INSERT ON tasks BEGIN
    INSERT INTO search (rowid, text, task)
      VALUES (new.row * 8, new.title || char(10) || new.description, new.row);
  END;
CREATE TRIGGER search_task_text AFTER UPDATE OF title, description ON tasks
  WHEN old.title IS NOT new.title OR old.description IS NOT new.description BEGIN
    UPDATE search SET text = new.title || char(10) || new.description WHERE rowid = new.row * 8;
  END;
COMMIT;
PRAGMA user_version = 20;
