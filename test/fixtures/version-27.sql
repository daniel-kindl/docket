-- A database of version 27, written by the build of 0.3.1 (commit 50eca04). All data is invented.
BEGIN TRANSACTION;
CREATE TABLE settings (name TEXT PRIMARY KEY, value TEXT NOT NULL) STRICT;
INSERT INTO "settings" VALUES('password','0a0988c06e5c15e7f0e143e89dcc54fe:78d7c806c6b7b84cc36768837bc3c7a576d79e2b093e484214583cd799b519a4');
INSERT INTO "settings" VALUES('version','{"version":"0.3.1","since":"2027-01-04T09:00:00.000Z"}');
CREATE TABLE login_failures (at TEXT NOT NULL) STRICT;
CREATE TABLE sessions (
    token_hash TEXT PRIMARY KEY,
    origin TEXT NOT NULL,
    used_at TEXT NOT NULL
  ) STRICT;
INSERT INTO "sessions" VALUES('87d0b437aade62b38a64e9a9fd72aa841e98fe9bd164c94eb1a47cd68b92254a','http://127.0.0.1:22332','2027-01-04T09:24:00.000Z');
CREATE TABLE keys (
    number INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL UNIQUE COLLATE NOCASE,
    key_hash TEXT NOT NULL UNIQUE,
    created_at TEXT NOT NULL,
    revoked_at TEXT
  , used_at TEXT) STRICT;
INSERT INTO "keys" VALUES(1,'Claude','ab8f1f9b560fc780065e1fa3c38d6c5c8509311b4ac6aee30fde937c9926f04f','2027-01-04T09:00:00.000Z',NULL,'2027-01-04T09:25:00.000Z');
INSERT INTO "keys" VALUES(2,'Codex','faa57a67ab02f8b5e201ca3b04f874b0b9a6cfd0009e700f705816b705aa3724','2027-01-04T09:00:00.000Z',NULL,'2027-01-04T09:25:00.000Z');
CREATE TABLE projects (
    key TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    last_number INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL
  , workspace INTEGER REFERENCES workspaces (number), position INTEGER NOT NULL DEFAULT 0, repository TEXT, description TEXT NOT NULL DEFAULT '', archived_at TEXT, agents_complete INTEGER NOT NULL DEFAULT 0, actor TEXT NOT NULL DEFAULT 'owner', actor_key INTEGER REFERENCES keys (number), color INTEGER NOT NULL DEFAULT 1) STRICT;
INSERT INTO "projects" VALUES('LITE','Lighthouse',1,'2027-01-04T09:00:00.000Z',2,1,NULL,'',NULL,0,'owner',NULL,1);
INSERT INTO "projects" VALUES('HARB','Harbor',21,'2027-01-04T09:00:00.000Z',1,2,NULL,'',NULL,0,'owner',NULL,1);
INSERT INTO "projects" VALUES('FERR','Ferry',1,'2027-01-04T09:00:00.000Z',1,1,NULL,'',NULL,0,'owner',NULL,1);
INSERT INTO "projects" VALUES('PIER','Old pier',0,'2027-01-04T09:00:00.000Z',1,3,NULL,'','2027-01-04T09:00:00.000Z',0,'owner',NULL,1);
INSERT INTO "projects" VALUES('BUOY','Buoys',0,'2027-01-04T09:00:00.000Z',2,2,NULL,'',NULL,0,'owner',NULL,1);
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
INSERT INTO "tasks" VALUES(1,'HARB-1','HARB','Later, low','','backlog','2027-01-04T09:01:00.000Z','2027-01-04T09:01:00.000Z','agent',1,'low',NULL,0,0,1,'[]',0,'[]','[]',8,NULL);
INSERT INTO "tasks" VALUES(2,'HARB-2','HARB','Later, urgent','','backlog','2027-01-04T09:02:00.000Z','2027-01-04T09:02:00.000Z','agent',1,'urgent',NULL,0,0,1,'[]',0,'[]','[]',8,NULL);
INSERT INTO "tasks" VALUES(3,'HARB-3','HARB','Later, normal','','backlog','2027-01-04T09:03:00.000Z','2027-01-04T09:03:00.000Z','agent',1,'normal',NULL,0,0,1,'[]',0,'[]','[]',8,NULL);
INSERT INTO "tasks" VALUES(4,'HARB-4','HARB','Next, normal','','ready','2027-01-04T09:04:00.000Z','2027-01-04T09:04:00.000Z','agent',1,'normal',NULL,0,0,1,'[]',0,'[]','[]',9,1);
INSERT INTO "tasks" VALUES(5,'HARB-5','HARB','Next, normal with a date','','ready','2027-01-04T09:05:00.000Z','2027-01-04T09:05:00.000Z','agent',1,'normal','2027-02-01',0,0,1,'[]',0,'[]','[]',9,NULL);
INSERT INTO "tasks" VALUES(6,'HARB-6','HARB','Next, high','','ready','2027-01-04T09:06:00.000Z','2027-01-04T09:06:00.000Z','agent',1,'high',NULL,0,0,1,'[]',0,'["owner"]','[]',9,NULL);
INSERT INTO "tasks" VALUES(7,'FERR-1','FERR','Next in the ferry','','ready','2027-01-04T09:07:00.000Z','2027-01-04T09:07:00.000Z','agent',1,'normal',NULL,0,0,1,'[]',0,'[]','[]',16,NULL);
INSERT INTO "tasks" VALUES(8,'LITE-1','LITE','Next in the lighthouse','','ready','2027-01-04T09:08:00.000Z','2027-01-04T09:08:00.000Z','agent',1,'urgent',NULL,0,0,1,'[]',0,'[]','[]',2,NULL);
INSERT INTO "tasks" VALUES(9,'HARB-7','HARB','Next, blocked','','ready','2027-01-04T09:09:00.000Z','2027-01-04T09:09:00.000Z','agent',1,'normal',NULL,0,0,1,'[]',0,'[]','[]',9,NULL);
INSERT INTO "tasks" VALUES(10,'HARB-8','HARB','Next, in the second status','','ready','2027-01-04T09:10:00.000Z','2027-01-04T09:10:00.000Z','agent',1,'normal',NULL,0,0,1,'[]',0,'[]','[]',36,NULL);
INSERT INTO "tasks" VALUES(11,'HARB-9','HARB','Next, answered','','ready','2027-01-04T09:11:00.000Z','2027-01-04T09:11:00.000Z','agent',1,'low',NULL,1,0,1,'[]',0,'[]','[]',9,NULL);
INSERT INTO "tasks" VALUES(12,'HARB-10','HARB','Next, with a question','','ready','2027-01-04T09:12:00.000Z','2027-01-04T09:12:00.000Z','agent',1,'urgent',NULL,0,0,1,'[]',0,'[]','[]',9,NULL);
INSERT INTO "tasks" VALUES(13,'HARB-11','HARB','In work','','active','2027-01-04T09:13:00.000Z','2027-01-04T09:13:00.000Z','agent',1,'normal',NULL,0,0,1,'[]',0,'[]','[]',10,NULL);
INSERT INTO "tasks" VALUES(14,'HARB-12','HARB','In review','','review','2027-01-04T09:14:00.000Z','2027-01-04T09:14:00.000Z','agent',1,'normal',NULL,0,1,1,'[]',0,'[]','[]',11,NULL);
INSERT INTO "tasks" VALUES(15,'HARB-13','HARB','Three reviews','','ready','2027-01-04T09:15:00.000Z','2027-01-04T09:15:00.000Z','agent',1,'normal',NULL,0,3,1,'[]',0,'[]','[]',9,NULL);
INSERT INTO "tasks" VALUES(16,'HARB-14','HARB','Done without a pull request','','done','2027-01-04T09:16:00.000Z','2027-01-04T09:16:00.000Z','agent',1,'normal',NULL,0,0,1,'[]',0,'[]','[]',12,NULL);
INSERT INTO "tasks" VALUES(17,'HARB-15','HARB','Done with an open one','','done','2027-01-04T09:17:00.000Z','2027-01-04T09:17:00.000Z','agent',1,'normal',NULL,0,0,1,'[]',0,'[]','[]',12,NULL);
INSERT INTO "tasks" VALUES(18,'HARB-16','HARB','Done with a closed one','','done','2027-01-04T09:18:00.000Z','2027-01-04T09:18:00.000Z','agent',1,'normal',NULL,0,0,1,'[]',0,'[]','[]',12,NULL);
INSERT INTO "tasks" VALUES(19,'HARB-17','HARB','Done and merged with a newer commit','','done','2027-01-04T09:19:00.000Z','2027-01-04T09:19:00.000Z','agent',1,'normal',NULL,0,0,1,'[]',0,'[]','[]',12,NULL);
INSERT INTO "tasks" VALUES(20,'HARB-18','HARB','Done, its link removed','','done','2027-01-04T09:20:00.000Z','2027-01-04T09:20:00.000Z','agent',1,'normal',NULL,0,0,1,'[]',0,'[]','[]',12,NULL);
INSERT INTO "tasks" VALUES(21,'HARB-19','HARB','Done, its link replaced','','done','2027-01-04T09:21:00.000Z','2027-01-04T09:21:00.000Z','agent',1,'normal',NULL,0,0,1,'[]',0,'[]','[]',12,NULL);
INSERT INTO "tasks" VALUES(22,'HARB-20','HARB','Completed','','completed','2027-01-04T09:24:00.000Z','2027-01-04T09:24:00.000Z','agent',1,'normal',NULL,0,0,1,'[]',0,'[]','[]',13,NULL);
INSERT INTO "tasks" VALUES(23,'HARB-21','HARB','Cancelled','','cancelled','2027-01-04T09:25:00.000Z','2027-01-04T09:25:00.000Z','agent',1,'normal',NULL,0,0,1,'[]',0,'[]','[]',14,NULL);
CREATE TABLE claims (
    task TEXT NOT NULL REFERENCES tasks (id),
    number INTEGER NOT NULL,
    secret_hash TEXT NOT NULL UNIQUE,
    key INTEGER NOT NULL REFERENCES keys (number),
    started_at TEXT NOT NULL,
    ended_at TEXT, active_at TEXT NOT NULL DEFAULT '', end_reason TEXT, active_category TEXT NOT NULL DEFAULT 'active',
    PRIMARY KEY (task, number)
  ) STRICT;
INSERT INTO "claims" VALUES('HARB-9',1,'143c50c4eccc72e912afc33ce6d3d6e23b58f701d440e0695ffb41370397faaf',1,'2027-01-04T09:11:00.000Z','2027-01-04T09:11:00.000Z','2027-01-04T09:11:00.000Z','asked','ready');
INSERT INTO "claims" VALUES('HARB-10',1,'84f362509f7c8806ac5e2ecd0daef75602d15ac235c4d3e46a65ed7dbfd637d2',1,'2027-01-04T09:12:00.000Z','2027-01-04T09:12:00.000Z','2027-01-04T09:12:00.000Z','asked','ready');
INSERT INTO "claims" VALUES('HARB-11',1,'06e9de69d9a8216d1345928aebe6f85e3249639ce71b53e6bb99dd51675f0839',1,'2027-01-04T09:13:00.000Z',NULL,'2027-01-04T09:13:00.000Z',NULL,'active');
INSERT INTO "claims" VALUES('HARB-12',1,'4acb709732b7f216048c52ca0db0239125192f7a5239873e79b1b5692f56f273',2,'2027-01-04T09:14:00.000Z',NULL,'2027-01-04T09:14:00.000Z',NULL,'review');
INSERT INTO "claims" VALUES('HARB-13',1,'d844257d96f38466c67c6f8383353bb27dd7aeb0cbb8677f9de43472055b0ac4',1,'2027-01-04T09:15:00.000Z','2027-01-04T09:15:00.000Z','2027-01-04T09:15:00.000Z','failed_reviews','ready');
INSERT INTO "claims" VALUES('HARB-14',1,'0b3100becdea1619c58f0824f0d70d017b67c7fd44368c1a3b4161c95c400e96',1,'2027-01-04T09:16:00.000Z','2027-01-04T09:16:00.000Z','2027-01-04T09:16:00.000Z','moved','done');
INSERT INTO "claims" VALUES('HARB-15',1,'49235f281c4dde868b3db1aa619a6b478dae28bf0a0c4d2ad037166ca699c792',1,'2027-01-04T09:17:00.000Z','2027-01-04T09:17:00.000Z','2027-01-04T09:17:00.000Z','moved','done');
INSERT INTO "claims" VALUES('HARB-16',1,'24f48a77812fb741b026fd49499c96863b1203c089700d1d04bb7f43ebc37def',1,'2027-01-04T09:18:00.000Z','2027-01-04T09:18:00.000Z','2027-01-04T09:18:00.000Z','moved','done');
INSERT INTO "claims" VALUES('HARB-17',1,'5e49cadce0f37d014d41354a542de0251b917ffd0f25e3752bf58a6e776d19da',1,'2027-01-04T09:19:00.000Z','2027-01-04T09:19:00.000Z','2027-01-04T09:19:00.000Z','moved','done');
INSERT INTO "claims" VALUES('HARB-18',1,'ce62faac4050a2420b18f829a44dcb13244d1230f114e56d625c58055f0617ed',1,'2027-01-04T09:20:00.000Z','2027-01-04T09:20:00.000Z','2027-01-04T09:20:00.000Z','moved','done');
INSERT INTO "claims" VALUES('HARB-19',1,'f75b2eaebece24d46f856ceaab4c2c3f549348c13cff999617e0e7a7f44b31d2',1,'2027-01-04T09:21:00.000Z','2027-01-04T09:21:00.000Z','2027-01-04T09:21:00.000Z','moved','done');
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
INSERT INTO "submissions" VALUES('HARB-12',1,'first-revision','The first try',2,1,'2027-01-04T09:14:00.000Z',0);
INSERT INTO "submissions" VALUES('HARB-12',2,'second-revision','The second try',2,1,'2027-01-04T09:14:00.000Z',1);
INSERT INTO "submissions" VALUES('HARB-13',1,'r1','',1,1,'2027-01-04T09:15:00.000Z',0);
INSERT INTO "submissions" VALUES('HARB-13',2,'r1','',1,1,'2027-01-04T09:15:00.000Z',0);
INSERT INTO "submissions" VALUES('HARB-13',3,'r1','',1,1,'2027-01-04T09:15:00.000Z',0);
INSERT INTO "submissions" VALUES('HARB-14',1,'r1','',1,1,'2027-01-04T09:16:00.000Z',1);
INSERT INTO "submissions" VALUES('HARB-15',1,'','Note of Done with an open one',1,1,'2027-01-04T09:17:00.000Z',1);
INSERT INTO "submissions" VALUES('HARB-16',1,'','Note of Done with a closed one',1,1,'2027-01-04T09:18:00.000Z',1);
INSERT INTO "submissions" VALUES('HARB-17',1,'','Note of Done and merged with a newer commit',1,1,'2027-01-04T09:19:00.000Z',1);
INSERT INTO "submissions" VALUES('HARB-18',1,'','Note of Done, its link removed',1,1,'2027-01-04T09:20:00.000Z',0);
INSERT INTO "submissions" VALUES('HARB-19',1,'','Note of Done, its link replaced',1,1,'2027-01-04T09:21:00.000Z',0);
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
INSERT INTO "reviews" VALUES('HARB-12',1,'R','request_changes','["Finding 1"]',1,'2027-01-04T09:14:00.000Z');
INSERT INTO "reviews" VALUES('HARB-13',1,'R','request_changes','["Finding 1"]',2,'2027-01-04T09:15:00.000Z');
INSERT INTO "reviews" VALUES('HARB-13',2,'R','request_changes','["Finding 2"]',2,'2027-01-04T09:15:00.000Z');
INSERT INTO "reviews" VALUES('HARB-13',3,'R','request_changes','["Finding 3"]',2,'2027-01-04T09:15:00.000Z');
INSERT INTO "reviews" VALUES('HARB-14',1,'R','approve','[]',2,'2027-01-04T09:16:00.000Z');
INSERT INTO "reviews" VALUES('HARB-15',1,'R','approve','[]',2,'2027-01-04T09:17:00.000Z');
INSERT INTO "reviews" VALUES('HARB-16',1,'R','approve','[]',2,'2027-01-04T09:18:00.000Z');
INSERT INTO "reviews" VALUES('HARB-17',1,'R','approve','[]',2,'2027-01-04T09:19:00.000Z');
INSERT INTO "reviews" VALUES('HARB-18',1,'R','approve','[]',2,'2027-01-04T09:20:00.000Z');
INSERT INTO "reviews" VALUES('HARB-19',1,'R','approve','[]',2,'2027-01-04T09:21:00.000Z');
CREATE TABLE moves (
    row INTEGER PRIMARY KEY AUTOINCREMENT,
    task TEXT NOT NULL REFERENCES tasks (id),
    category TEXT NOT NULL,
    actor TEXT NOT NULL,
    key INTEGER REFERENCES keys (number),
    claim INTEGER,
    at TEXT NOT NULL
  , note TEXT NOT NULL DEFAULT '', submission INTEGER, undone INTEGER NOT NULL DEFAULT 0) STRICT;
INSERT INTO "moves" VALUES(1,'HARB-1','backlog','agent',1,NULL,'2027-01-04T09:01:00.000Z','',NULL,0);
INSERT INTO "moves" VALUES(2,'HARB-2','backlog','agent',1,NULL,'2027-01-04T09:02:00.000Z','',NULL,0);
INSERT INTO "moves" VALUES(3,'HARB-3','backlog','agent',1,NULL,'2027-01-04T09:03:00.000Z','',NULL,0);
INSERT INTO "moves" VALUES(4,'HARB-4','backlog','agent',1,NULL,'2027-01-04T09:04:00.000Z','',NULL,0);
INSERT INTO "moves" VALUES(5,'HARB-4','ready','agent',1,NULL,'2027-01-04T09:04:00.000Z','',NULL,0);
INSERT INTO "moves" VALUES(6,'HARB-5','backlog','agent',1,NULL,'2027-01-04T09:05:00.000Z','',NULL,0);
INSERT INTO "moves" VALUES(7,'HARB-5','ready','agent',1,NULL,'2027-01-04T09:05:00.000Z','',NULL,0);
INSERT INTO "moves" VALUES(8,'HARB-6','backlog','agent',1,NULL,'2027-01-04T09:06:00.000Z','',NULL,0);
INSERT INTO "moves" VALUES(9,'HARB-6','ready','agent',1,NULL,'2027-01-04T09:06:00.000Z','',NULL,0);
INSERT INTO "moves" VALUES(10,'FERR-1','backlog','agent',1,NULL,'2027-01-04T09:07:00.000Z','',NULL,0);
INSERT INTO "moves" VALUES(11,'FERR-1','ready','agent',1,NULL,'2027-01-04T09:07:00.000Z','',NULL,0);
INSERT INTO "moves" VALUES(12,'LITE-1','backlog','agent',1,NULL,'2027-01-04T09:08:00.000Z','',NULL,0);
INSERT INTO "moves" VALUES(13,'LITE-1','ready','agent',1,NULL,'2027-01-04T09:08:00.000Z','',NULL,0);
INSERT INTO "moves" VALUES(14,'HARB-7','backlog','agent',1,NULL,'2027-01-04T09:09:00.000Z','',NULL,0);
INSERT INTO "moves" VALUES(15,'HARB-7','ready','agent',1,NULL,'2027-01-04T09:09:00.000Z','',NULL,0);
INSERT INTO "moves" VALUES(16,'HARB-8','backlog','agent',1,NULL,'2027-01-04T09:10:00.000Z','',NULL,0);
INSERT INTO "moves" VALUES(17,'HARB-8','ready','agent',1,NULL,'2027-01-04T09:10:00.000Z','',NULL,0);
INSERT INTO "moves" VALUES(18,'HARB-9','backlog','agent',1,NULL,'2027-01-04T09:11:00.000Z','',NULL,0);
INSERT INTO "moves" VALUES(19,'HARB-9','ready','agent',1,NULL,'2027-01-04T09:11:00.000Z','',NULL,0);
INSERT INTO "moves" VALUES(20,'HARB-9','active','agent',1,1,'2027-01-04T09:11:00.000Z','',NULL,0);
INSERT INTO "moves" VALUES(21,'HARB-9','ready','agent',1,1,'2027-01-04T09:11:00.000Z','',NULL,0);
INSERT INTO "moves" VALUES(22,'HARB-10','backlog','agent',1,NULL,'2027-01-04T09:12:00.000Z','',NULL,0);
INSERT INTO "moves" VALUES(23,'HARB-10','ready','agent',1,NULL,'2027-01-04T09:12:00.000Z','',NULL,0);
INSERT INTO "moves" VALUES(24,'HARB-10','active','agent',1,1,'2027-01-04T09:12:00.000Z','',NULL,0);
INSERT INTO "moves" VALUES(25,'HARB-10','ready','agent',1,1,'2027-01-04T09:12:00.000Z','',NULL,0);
INSERT INTO "moves" VALUES(26,'HARB-11','backlog','agent',1,NULL,'2027-01-04T09:13:00.000Z','',NULL,0);
INSERT INTO "moves" VALUES(27,'HARB-11','ready','agent',1,NULL,'2027-01-04T09:13:00.000Z','',NULL,0);
INSERT INTO "moves" VALUES(28,'HARB-11','active','agent',1,1,'2027-01-04T09:13:00.000Z','',NULL,0);
INSERT INTO "moves" VALUES(29,'HARB-12','backlog','agent',1,NULL,'2027-01-04T09:14:00.000Z','',NULL,0);
INSERT INTO "moves" VALUES(30,'HARB-12','ready','agent',1,NULL,'2027-01-04T09:14:00.000Z','',NULL,0);
INSERT INTO "moves" VALUES(31,'HARB-12','active','agent',2,1,'2027-01-04T09:14:00.000Z','',NULL,0);
INSERT INTO "moves" VALUES(32,'HARB-12','review','agent',2,1,'2027-01-04T09:14:00.000Z','',1,0);
INSERT INTO "moves" VALUES(33,'HARB-12','active','system',NULL,NULL,'2027-01-04T09:14:00.000Z','',1,0);
INSERT INTO "moves" VALUES(34,'HARB-12','review','agent',2,1,'2027-01-04T09:14:00.000Z','',2,0);
INSERT INTO "moves" VALUES(35,'HARB-13','backlog','agent',1,NULL,'2027-01-04T09:15:00.000Z','',NULL,0);
INSERT INTO "moves" VALUES(36,'HARB-13','ready','agent',1,NULL,'2027-01-04T09:15:00.000Z','',NULL,0);
INSERT INTO "moves" VALUES(37,'HARB-13','active','agent',1,1,'2027-01-04T09:15:00.000Z','',NULL,0);
INSERT INTO "moves" VALUES(38,'HARB-13','review','agent',1,1,'2027-01-04T09:15:00.000Z','',1,0);
INSERT INTO "moves" VALUES(39,'HARB-13','active','system',NULL,NULL,'2027-01-04T09:15:00.000Z','',1,0);
INSERT INTO "moves" VALUES(40,'HARB-13','review','agent',1,1,'2027-01-04T09:15:00.000Z','',2,0);
INSERT INTO "moves" VALUES(41,'HARB-13','active','system',NULL,NULL,'2027-01-04T09:15:00.000Z','',2,0);
INSERT INTO "moves" VALUES(42,'HARB-13','review','agent',1,1,'2027-01-04T09:15:00.000Z','',3,0);
INSERT INTO "moves" VALUES(43,'HARB-13','ready','system',NULL,NULL,'2027-01-04T09:15:00.000Z','',3,0);
INSERT INTO "moves" VALUES(44,'HARB-14','backlog','agent',1,NULL,'2027-01-04T09:16:00.000Z','',NULL,0);
INSERT INTO "moves" VALUES(45,'HARB-14','ready','agent',1,NULL,'2027-01-04T09:16:00.000Z','',NULL,0);
INSERT INTO "moves" VALUES(46,'HARB-14','active','agent',1,1,'2027-01-04T09:16:00.000Z','',NULL,0);
INSERT INTO "moves" VALUES(47,'HARB-14','review','agent',1,1,'2027-01-04T09:16:00.000Z','',1,0);
INSERT INTO "moves" VALUES(48,'HARB-14','done','agent',1,1,'2027-01-04T09:16:00.000Z','',NULL,0);
INSERT INTO "moves" VALUES(49,'HARB-15','backlog','agent',1,NULL,'2027-01-04T09:17:00.000Z','',NULL,0);
INSERT INTO "moves" VALUES(50,'HARB-15','ready','agent',1,NULL,'2027-01-04T09:17:00.000Z','',NULL,0);
INSERT INTO "moves" VALUES(51,'HARB-15','active','agent',1,1,'2027-01-04T09:17:00.000Z','',NULL,0);
INSERT INTO "moves" VALUES(52,'HARB-15','review','agent',1,1,'2027-01-04T09:17:00.000Z','',1,0);
INSERT INTO "moves" VALUES(53,'HARB-15','done','agent',1,1,'2027-01-04T09:17:00.000Z','',NULL,0);
INSERT INTO "moves" VALUES(54,'HARB-16','backlog','agent',1,NULL,'2027-01-04T09:18:00.000Z','',NULL,0);
INSERT INTO "moves" VALUES(55,'HARB-16','ready','agent',1,NULL,'2027-01-04T09:18:00.000Z','',NULL,0);
INSERT INTO "moves" VALUES(56,'HARB-16','active','agent',1,1,'2027-01-04T09:18:00.000Z','',NULL,0);
INSERT INTO "moves" VALUES(57,'HARB-16','review','agent',1,1,'2027-01-04T09:18:00.000Z','',1,0);
INSERT INTO "moves" VALUES(58,'HARB-16','done','agent',1,1,'2027-01-04T09:18:00.000Z','',NULL,0);
INSERT INTO "moves" VALUES(59,'HARB-17','backlog','agent',1,NULL,'2027-01-04T09:19:00.000Z','',NULL,0);
INSERT INTO "moves" VALUES(60,'HARB-17','ready','agent',1,NULL,'2027-01-04T09:19:00.000Z','',NULL,0);
INSERT INTO "moves" VALUES(61,'HARB-17','active','agent',1,1,'2027-01-04T09:19:00.000Z','',NULL,0);
INSERT INTO "moves" VALUES(62,'HARB-17','review','agent',1,1,'2027-01-04T09:19:00.000Z','',1,0);
INSERT INTO "moves" VALUES(63,'HARB-17','done','agent',1,1,'2027-01-04T09:19:00.000Z','',NULL,0);
INSERT INTO "moves" VALUES(64,'HARB-18','backlog','agent',1,NULL,'2027-01-04T09:20:00.000Z','',NULL,0);
INSERT INTO "moves" VALUES(65,'HARB-18','ready','agent',1,NULL,'2027-01-04T09:20:00.000Z','',NULL,0);
INSERT INTO "moves" VALUES(66,'HARB-18','active','agent',1,1,'2027-01-04T09:20:00.000Z','',NULL,0);
INSERT INTO "moves" VALUES(67,'HARB-18','review','agent',1,1,'2027-01-04T09:20:00.000Z','',1,0);
INSERT INTO "moves" VALUES(68,'HARB-18','done','agent',1,1,'2027-01-04T09:20:00.000Z','',NULL,0);
INSERT INTO "moves" VALUES(69,'HARB-19','backlog','agent',1,NULL,'2027-01-04T09:21:00.000Z','',NULL,0);
INSERT INTO "moves" VALUES(70,'HARB-19','ready','agent',1,NULL,'2027-01-04T09:21:00.000Z','',NULL,0);
INSERT INTO "moves" VALUES(71,'HARB-19','active','agent',1,1,'2027-01-04T09:21:00.000Z','',NULL,0);
INSERT INTO "moves" VALUES(72,'HARB-19','review','agent',1,1,'2027-01-04T09:21:00.000Z','',1,0);
INSERT INTO "moves" VALUES(73,'HARB-19','done','agent',1,1,'2027-01-04T09:21:00.000Z','',NULL,0);
INSERT INTO "moves" VALUES(74,'HARB-20','backlog','agent',1,NULL,'2027-01-04T09:24:00.000Z','',NULL,0);
INSERT INTO "moves" VALUES(75,'HARB-20','ready','agent',1,NULL,'2027-01-04T09:24:00.000Z','',NULL,0);
INSERT INTO "moves" VALUES(76,'HARB-20','completed','owner',NULL,NULL,'2027-01-04T09:24:00.000Z','',NULL,0);
INSERT INTO "moves" VALUES(77,'HARB-21','backlog','agent',1,NULL,'2027-01-04T09:25:00.000Z','',NULL,0);
INSERT INTO "moves" VALUES(78,'HARB-21','ready','agent',1,NULL,'2027-01-04T09:25:00.000Z','',NULL,0);
INSERT INTO "moves" VALUES(79,'HARB-21','cancelled','agent',2,NULL,'2027-01-04T09:25:00.000Z','Nobody needs it',NULL,0);
CREATE TABLE notes (
    row INTEGER PRIMARY KEY AUTOINCREMENT,
    task TEXT NOT NULL REFERENCES tasks (id),
    kind TEXT NOT NULL,
    text TEXT NOT NULL,
    key INTEGER NOT NULL REFERENCES keys (number),
    claim INTEGER NOT NULL,
    at TEXT NOT NULL
  ) STRICT;
INSERT INTO "notes" VALUES(1,'HARB-11','progress','Half of it',1,1,'2027-01-04T09:13:00.000Z');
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
    attempts INTEGER NOT NULL DEFAULT 0, note TEXT,
    UNIQUE (task, number)
  ) STRICT;
INSERT INTO "questions" VALUES(1,'HARB-9',1,'Which color?','[{"answer":"Red","result":"It is easy to see."},{"answer":"Green","result":"It is calm."}]','agent',1,1,'2027-01-04T09:11:00.000Z','2027-01-04T09:11:00.000Z','Red',21,'off',0,'A dark one');
INSERT INTO "questions" VALUES(2,'HARB-10',1,'How deep?','[]','agent',1,1,'2027-01-04T09:12:00.000Z',NULL,NULL,NULL,'off',0,NULL);
INSERT INTO "questions" VALUES(3,'HARB-13',1,'Three reviews in a row requested changes. How should the work go on?','[]','system',NULL,NULL,'2027-01-04T09:15:00.000Z',NULL,NULL,NULL,'off',0,NULL);
CREATE TABLE handovers (
    task TEXT NOT NULL,
    submission INTEGER NOT NULL,
    summary TEXT NOT NULL,
    how_to_check TEXT NOT NULL,
    key INTEGER NOT NULL REFERENCES keys (number),
    claim INTEGER NOT NULL,
    at TEXT NOT NULL, last_change INTEGER NOT NULL DEFAULT 0, not_tested TEXT,
    PRIMARY KEY (task, submission),
    FOREIGN KEY (task, submission) REFERENCES submissions (task, number)
  ) STRICT;
INSERT INTO "handovers" VALUES('HARB-14',1,'It works.','Open it.',1,1,'2027-01-04T09:16:00.000Z',0,NULL);
INSERT INTO "handovers" VALUES('HARB-15',1,'It works.','Open it.',1,1,'2027-01-04T09:17:00.000Z',3,NULL);
INSERT INTO "handovers" VALUES('HARB-16',1,'It works.','Open it.',1,1,'2027-01-04T09:18:00.000Z',4,NULL);
INSERT INTO "handovers" VALUES('HARB-17',1,'It works.','Open it.',1,1,'2027-01-04T09:19:00.000Z',5,NULL);
INSERT INTO "handovers" VALUES('HARB-18',1,'It works.','Open it.',1,1,'2027-01-04T09:20:00.000Z',6,NULL);
INSERT INTO "handovers" VALUES('HARB-19',1,'It works.','Open it.',1,1,'2027-01-04T09:21:00.000Z',7,NULL);
CREATE TABLE blockers (
    task TEXT NOT NULL REFERENCES tasks (id),
    blocker TEXT NOT NULL REFERENCES tasks (id),
    PRIMARY KEY (task, blocker)
  ) STRICT;
INSERT INTO "blockers" VALUES('HARB-7','HARB-1');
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
INSERT INTO "changes" VALUES(1,'HARB-7','blocked_by','','HARB-1','agent',1,NULL,'2027-01-04T09:09:00.000Z');
INSERT INTO "changes" VALUES(2,'HARB-8','status','Ready','Soon','agent',1,NULL,'2027-01-04T09:10:00.000Z');
INSERT INTO "changes" VALUES(3,'HARB-15','pull_requests','','https://github.com/octo/harbor/pull/1','agent',1,1,'2027-01-04T09:17:00.000Z');
INSERT INTO "changes" VALUES(4,'HARB-16','pull_requests','','https://github.com/octo/harbor/pull/2','agent',1,1,'2027-01-04T09:18:00.000Z');
INSERT INTO "changes" VALUES(5,'HARB-17','pull_requests','','https://github.com/octo/harbor/pull/3','agent',1,1,'2027-01-04T09:19:00.000Z');
INSERT INTO "changes" VALUES(6,'HARB-18','pull_requests','','https://github.com/octo/harbor/pull/4','agent',1,1,'2027-01-04T09:20:00.000Z');
INSERT INTO "changes" VALUES(7,'HARB-19','pull_requests','','https://github.com/octo/harbor/pull/5','agent',1,1,'2027-01-04T09:21:00.000Z');
INSERT INTO "changes" VALUES(8,'HARB-18','pull_requests','https://github.com/octo/harbor/pull/4','','owner',NULL,NULL,'2027-01-04T09:21:00.000Z');
INSERT INTO "changes" VALUES(9,'HARB-19','pull_requests','https://github.com/octo/harbor/pull/5','https://github.com/octo/harbor/pull/6','owner',NULL,NULL,'2027-01-04T09:21:00.000Z');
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
INSERT INTO "comments" VALUES(1,'HARB-1','A comment','agent',1,NULL,'2027-01-04T09:25:00.000Z');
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
INSERT INTO "pulls" VALUES(1,'https://github.com/octo/harbor/pull/1','Title of octo/harbor#1','open','1111111111111111111111111111111111111111','passing',1,1,0);
INSERT INTO "pulls" VALUES(2,'https://github.com/octo/harbor/pull/2','Title of octo/harbor#2','closed','1111111111111111111111111111111111111111','passing',1,1,0);
INSERT INTO "pulls" VALUES(3,'https://github.com/octo/harbor/pull/3','Title of octo/harbor#3','merged','9999999999999999999999999999999999999999','passing',1,1,0);
INSERT INTO "pulls" VALUES(4,'https://github.com/octo/harbor/pull/4','Title of octo/harbor#4','merged','9999999999999999999999999999999999999999','passing',1,1,0);
INSERT INTO "pulls" VALUES(5,'https://github.com/octo/harbor/pull/5','Title of octo/harbor#5','merged','9999999999999999999999999999999999999999','passing',1,1,0);
INSERT INTO "pulls" VALUES(6,'https://github.com/octo/harbor/pull/6','Title of octo/harbor#6','open','1111111111111111111111111111111111111111','passing',1,1,0);
CREATE TABLE task_pulls (
    task TEXT NOT NULL REFERENCES tasks (id),
    pull INTEGER NOT NULL REFERENCES pulls (number),
    place INTEGER NOT NULL,
    PRIMARY KEY (task, pull)
  ) STRICT;
INSERT INTO "task_pulls" VALUES('HARB-15',1,0);
INSERT INTO "task_pulls" VALUES('HARB-16',2,0);
INSERT INTO "task_pulls" VALUES('HARB-17',3,0);
INSERT INTO "task_pulls" VALUES('HARB-19',6,0);
CREATE TABLE submission_pulls (
    task TEXT NOT NULL,
    submission INTEGER NOT NULL,
    pull INTEGER NOT NULL REFERENCES pulls (number),
    place INTEGER NOT NULL,
    head TEXT NOT NULL,
    PRIMARY KEY (task, submission, pull),
    FOREIGN KEY (task, submission) REFERENCES submissions (task, number)
  ) STRICT;
INSERT INTO "submission_pulls" VALUES('HARB-15',1,1,0,'1111111111111111111111111111111111111111');
INSERT INTO "submission_pulls" VALUES('HARB-16',1,2,0,'1111111111111111111111111111111111111111');
INSERT INTO "submission_pulls" VALUES('HARB-17',1,3,0,'1111111111111111111111111111111111111111');
INSERT INTO "submission_pulls" VALUES('HARB-18',1,4,0,'1111111111111111111111111111111111111111');
INSERT INTO "submission_pulls" VALUES('HARB-19',1,5,0,'1111111111111111111111111111111111111111');
CREATE TABLE time_entries (
    number INTEGER PRIMARY KEY AUTOINCREMENT,
    task TEXT NOT NULL REFERENCES tasks (id),
    kind TEXT NOT NULL,
    key INTEGER REFERENCES keys (number),
    claim INTEGER,
    started_at TEXT NOT NULL,
    ended_at TEXT
  ) STRICT;
INSERT INTO "time_entries" VALUES(2,'HARB-10','waiting',NULL,NULL,'2027-01-04T09:12:00.000Z',NULL);
INSERT INTO "time_entries" VALUES(3,'HARB-11','timer',NULL,NULL,'2027-01-04T09:13:00.000Z',NULL);
INSERT INTO "time_entries" VALUES(4,'HARB-13','waiting',NULL,NULL,'2027-01-04T09:15:00.000Z',NULL);
INSERT INTO "time_entries" VALUES(5,'HARB-14','waiting',NULL,NULL,'2027-01-04T09:16:00.000Z',NULL);
INSERT INTO "time_entries" VALUES(6,'HARB-15','waiting',NULL,NULL,'2027-01-04T09:17:00.000Z',NULL);
INSERT INTO "time_entries" VALUES(7,'HARB-16','waiting',NULL,NULL,'2027-01-04T09:18:00.000Z',NULL);
INSERT INTO "time_entries" VALUES(8,'HARB-17','waiting',NULL,NULL,'2027-01-04T09:19:00.000Z',NULL);
INSERT INTO "time_entries" VALUES(9,'HARB-18','waiting',NULL,NULL,'2027-01-04T09:20:00.000Z',NULL);
INSERT INTO "time_entries" VALUES(10,'HARB-19','waiting',NULL,NULL,'2027-01-04T09:21:00.000Z',NULL);
CREATE TABLE workspaces (
    number INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    position INTEGER NOT NULL,
    archived_at TEXT
  , actor TEXT NOT NULL DEFAULT 'owner', actor_key INTEGER REFERENCES keys (number)) STRICT;
INSERT INTO "workspaces" VALUES(1,'General',1,NULL,'system',NULL);
INSERT INTO "workspaces" VALUES(2,'Side work',2,NULL,'owner',NULL);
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
INSERT INTO "statuses" VALUES(1,'LITE','backlog','Backlog',1,'system',NULL);
INSERT INTO "statuses" VALUES(2,'LITE','ready','Ready',1,'system',NULL);
INSERT INTO "statuses" VALUES(3,'LITE','active','Active',1,'system',NULL);
INSERT INTO "statuses" VALUES(4,'LITE','review','Review',1,'system',NULL);
INSERT INTO "statuses" VALUES(5,'LITE','done','Done',1,'system',NULL);
INSERT INTO "statuses" VALUES(6,'LITE','completed','Completed',1,'system',NULL);
INSERT INTO "statuses" VALUES(7,'LITE','cancelled','Cancelled',1,'system',NULL);
INSERT INTO "statuses" VALUES(8,'HARB','backlog','Backlog',1,'system',NULL);
INSERT INTO "statuses" VALUES(9,'HARB','ready','Ready',1,'system',NULL);
INSERT INTO "statuses" VALUES(10,'HARB','active','Active',1,'system',NULL);
INSERT INTO "statuses" VALUES(11,'HARB','review','Review',1,'system',NULL);
INSERT INTO "statuses" VALUES(12,'HARB','done','Done',1,'system',NULL);
INSERT INTO "statuses" VALUES(13,'HARB','completed','Completed',1,'system',NULL);
INSERT INTO "statuses" VALUES(14,'HARB','cancelled','Cancelled',1,'system',NULL);
INSERT INTO "statuses" VALUES(15,'FERR','backlog','Backlog',1,'system',NULL);
INSERT INTO "statuses" VALUES(16,'FERR','ready','Ready',1,'system',NULL);
INSERT INTO "statuses" VALUES(17,'FERR','active','Active',1,'system',NULL);
INSERT INTO "statuses" VALUES(18,'FERR','review','Review',1,'system',NULL);
INSERT INTO "statuses" VALUES(19,'FERR','done','Done',1,'system',NULL);
INSERT INTO "statuses" VALUES(20,'FERR','completed','Completed',1,'system',NULL);
INSERT INTO "statuses" VALUES(21,'FERR','cancelled','Cancelled',1,'system',NULL);
INSERT INTO "statuses" VALUES(22,'PIER','backlog','Backlog',1,'system',NULL);
INSERT INTO "statuses" VALUES(23,'PIER','ready','Ready',1,'system',NULL);
INSERT INTO "statuses" VALUES(24,'PIER','active','Active',1,'system',NULL);
INSERT INTO "statuses" VALUES(25,'PIER','review','Review',1,'system',NULL);
INSERT INTO "statuses" VALUES(26,'PIER','done','Done',1,'system',NULL);
INSERT INTO "statuses" VALUES(27,'PIER','completed','Completed',1,'system',NULL);
INSERT INTO "statuses" VALUES(28,'PIER','cancelled','Cancelled',1,'system',NULL);
INSERT INTO "statuses" VALUES(29,'BUOY','backlog','Backlog',1,'system',NULL);
INSERT INTO "statuses" VALUES(30,'BUOY','ready','Ready',1,'system',NULL);
INSERT INTO "statuses" VALUES(31,'BUOY','active','Active',1,'system',NULL);
INSERT INTO "statuses" VALUES(32,'BUOY','review','Review',1,'system',NULL);
INSERT INTO "statuses" VALUES(33,'BUOY','done','Done',1,'system',NULL);
INSERT INTO "statuses" VALUES(34,'BUOY','completed','Completed',1,'system',NULL);
INSERT INTO "statuses" VALUES(35,'BUOY','cancelled','Cancelled',1,'system',NULL);
INSERT INTO "statuses" VALUES(36,'HARB','ready','Soon',2,'agent',1);
CREATE VIRTUAL TABLE search USING fts5(
    text, task UNINDEXED, tokenize = 'unicode61 remove_diacritics 2'
  );
INSERT INTO search (search, rank) VALUES ('secure-delete', 1);
INSERT INTO "search" (rowid, text, task) VALUES(8,'Later, low
',1);
INSERT INTO "search" (rowid, text, task) VALUES(9,'A comment',1);
INSERT INTO "search" (rowid, text, task) VALUES(16,'Later, urgent
',2);
INSERT INTO "search" (rowid, text, task) VALUES(24,'Later, normal
',3);
INSERT INTO "search" (rowid, text, task) VALUES(32,'Next, normal
',4);
INSERT INTO "search" (rowid, text, task) VALUES(40,'Next, normal with a date
',5);
INSERT INTO "search" (rowid, text, task) VALUES(48,'Next, high
',6);
INSERT INTO "search" (rowid, text, task) VALUES(56,'Next in the ferry
',7);
INSERT INTO "search" (rowid, text, task) VALUES(64,'Next in the lighthouse
',8);
INSERT INTO "search" (rowid, text, task) VALUES(72,'Next, blocked
',9);
INSERT INTO "search" (rowid, text, task) VALUES(80,'Next, in the second status
',10);
INSERT INTO "search" (rowid, text, task) VALUES(88,'Next, answered
',11);
INSERT INTO "search" (rowid, text, task) VALUES(96,'Next, with a question
',12);
INSERT INTO "search" (rowid, text, task) VALUES(104,'In work
',13);
INSERT INTO "search" (rowid, text, task) VALUES(112,'In review
',14);
INSERT INTO "search" (rowid, text, task) VALUES(120,'Three reviews
',15);
INSERT INTO "search" (rowid, text, task) VALUES(128,'Done without a pull request
',16);
INSERT INTO "search" (rowid, text, task) VALUES(136,'Done with an open one
',17);
INSERT INTO "search" (rowid, text, task) VALUES(144,'Done with a closed one
',18);
INSERT INTO "search" (rowid, text, task) VALUES(152,'Done and merged with a newer commit
',19);
INSERT INTO "search" (rowid, text, task) VALUES(160,'Done, its link removed
',20);
INSERT INTO "search" (rowid, text, task) VALUES(168,'Done, its link replaced
',21);
INSERT INTO "search" (rowid, text, task) VALUES(176,'Completed
',22);
INSERT INTO "search" (rowid, text, task) VALUES(184,'Cancelled
',23);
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
INSERT INTO "views" VALUES(1,'Only the owner','list','"all"','{"labels":["owner"]}',NULL,'agent',1,NULL);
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
INSERT INTO "ideas" VALUES(1,'An idea','[]',1,NULL,'agent',1,NULL,'2027-01-04T09:25:00.000Z',NULL);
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
INSERT INTO "idea_search" (rowid, text, idea) VALUES(4,'An idea',1);
INSERT INTO "idea_search" (rowid, text, idea) VALUES(5,'',1);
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
INSERT INTO "milestones" VALUES(1,'HARB','Open the harbor','','open',NULL,'now','agent',1,'2027-01-04T09:00:00.000Z');
CREATE VIRTUAL TABLE milestone_search USING fts5(
    text, tokenize = 'unicode61 remove_diacritics 2'
  );
INSERT INTO milestone_search (milestone_search, rank) VALUES ('secure-delete', 1);
INSERT INTO "milestone_search" (rowid, text) VALUES(1,'Open the harbor
');
DELETE FROM "sqlite_sequence";
INSERT INTO "sqlite_sequence" VALUES('time_entries',10);
INSERT INTO "sqlite_sequence" VALUES('workspaces',2);
INSERT INTO "sqlite_sequence" VALUES('deletions',0);
INSERT INTO "sqlite_sequence" VALUES('statuses',36);
INSERT INTO "sqlite_sequence" VALUES('idea_titles',0);
INSERT INTO "sqlite_sequence" VALUES('keys',2);
INSERT INTO "sqlite_sequence" VALUES('views',1);
INSERT INTO "sqlite_sequence" VALUES('milestones',1);
INSERT INTO "sqlite_sequence" VALUES('tasks',23);
INSERT INTO "sqlite_sequence" VALUES('moves',79);
INSERT INTO "sqlite_sequence" VALUES('changes',9);
INSERT INTO "sqlite_sequence" VALUES('questions',3);
INSERT INTO "sqlite_sequence" VALUES('notes',1);
INSERT INTO "sqlite_sequence" VALUES('pulls',6);
INSERT INTO "sqlite_sequence" VALUES('comments',1);
INSERT INTO "sqlite_sequence" VALUES('ideas',1);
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
COMMIT;
PRAGMA user_version = 27;
