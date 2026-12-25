-- A database of version 1, written by the build of commit fbb09fa. All data is invented.
BEGIN TRANSACTION;
CREATE TABLE claims (
    task TEXT NOT NULL REFERENCES tasks (id),
    number INTEGER NOT NULL,
    secret_hash TEXT NOT NULL UNIQUE,
    key INTEGER NOT NULL REFERENCES keys (number),
    started_at TEXT NOT NULL,
    ended_at TEXT,
    PRIMARY KEY (task, number)
  ) STRICT;
INSERT INTO "claims" VALUES('HARB-1',1,'e3bc0457f6b5da5d18c87b3d41af9c85bfc23d819dff05ad8363933d18c79336',1,'2027-01-04T09:00:00.000Z','2027-01-04T09:00:00.000Z');
INSERT INTO "claims" VALUES('HARB-2',1,'d0b886bb7024096c93681ccc7fdb34469509de0a8f41239976c115adae4b90b2',1,'2027-01-04T09:10:00.000Z',NULL);
CREATE TABLE handovers (
    task TEXT PRIMARY KEY REFERENCES tasks (id),
    summary TEXT NOT NULL,
    how_to_check TEXT NOT NULL,
    key INTEGER NOT NULL REFERENCES keys (number),
    claim INTEGER NOT NULL,
    at TEXT NOT NULL
  ) STRICT;
INSERT INTO "handovers" VALUES('HARB-1','It works.','Open it.',1,1,'2027-01-04T09:00:00.000Z');
CREATE TABLE keys (
    number INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL UNIQUE COLLATE NOCASE,
    key_hash TEXT NOT NULL UNIQUE,
    created_at TEXT NOT NULL,
    revoked_at TEXT
  ) STRICT;
INSERT INTO "keys" VALUES(1,'Claude','4ed31dd53da0011434d474f7e9fa3bc9b8de51725294e2cb7a0783bc08268813','2027-01-04T09:00:00.000Z',NULL);
INSERT INTO "keys" VALUES(2,'Codex','f5a2a2773b8c2be0ebad61b1953185629181822891fd70abfdb966869e727538','2027-01-04T09:00:00.000Z',NULL);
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
INSERT INTO "moves" VALUES(2,'HARB-1','active','agent',1,1,'2027-01-04T09:00:00.000Z');
INSERT INTO "moves" VALUES(3,'HARB-1','review','agent',1,1,'2027-01-04T09:00:00.000Z');
INSERT INTO "moves" VALUES(4,'HARB-1','done','agent',1,1,'2027-01-04T09:00:00.000Z');
INSERT INTO "moves" VALUES(5,'HARB-2','ready','owner',NULL,NULL,'2027-01-04T09:00:00.000Z');
INSERT INTO "moves" VALUES(6,'HARB-2','active','agent',1,1,'2027-01-04T09:10:00.000Z');
INSERT INTO "moves" VALUES(7,'HARB-2','review','agent',1,1,'2027-01-04T10:10:00.000Z');
INSERT INTO "moves" VALUES(8,'HARB-3','ready','owner',NULL,NULL,'2027-01-04T10:40:00.000Z');
CREATE TABLE projects (
    key TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    last_number INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL
  ) STRICT;
INSERT INTO "projects" VALUES('HARB','Harbor',3,'2027-01-04T09:00:00.000Z');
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
INSERT INTO "reviews" VALUES('HARB-2',1,'R','approve','[]',2,'2027-01-04T10:40:00.000Z');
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
INSERT INTO "submissions" VALUES('HARB-2',1,'r1','',1,1,'2027-01-04T10:10:00.000Z');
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
  ) STRICT;
INSERT INTO "tasks" VALUES(1,'HARB-1','HARB','Finished before the update','','done','2027-01-04T09:00:00.000Z','2027-01-04T09:00:00.000Z','owner',NULL);
INSERT INTO "tasks" VALUES(2,'HARB-2','HARB','In review before the update','Text','review','2027-01-04T10:10:00.000Z','2027-01-04T09:00:00.000Z','owner',NULL);
INSERT INTO "tasks" VALUES(3,'HARB-3','HARB','Ready before the update','','ready','2027-01-04T10:40:00.000Z','2027-01-04T10:40:00.000Z','owner',NULL);
CREATE INDEX tasks_by_category ON tasks (category, created_at, row);
CREATE INDEX tasks_by_project ON tasks (project);
CREATE UNIQUE INDEX one_claim ON claims (task) WHERE ended_at IS NULL;
CREATE INDEX moves_by_task ON moves (task, row);
DELETE FROM "sqlite_sequence";
INSERT INTO "sqlite_sequence" VALUES('keys',2);
INSERT INTO "sqlite_sequence" VALUES('tasks',3);
INSERT INTO "sqlite_sequence" VALUES('moves',8);
COMMIT;
PRAGMA user_version = 1;
