-- A database of version 18, written by the build of commit ed9694c. All data is invented.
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
INSERT INTO "changes" VALUES(1,'HARB-1','labels','','údržba, Light','owner',NULL,NULL,'2027-01-04T06:00:00.000Z');
INSERT INTO "changes" VALUES(2,'ANCH-3','labels','','sklad','owner',NULL,NULL,'2027-01-04T08:50:00.000Z');
INSERT INTO "changes" VALUES(3,'ANCH-2','labels','','údržba, night shift','owner',NULL,NULL,'2027-01-04T09:05:00.000Z');
INSERT INTO "changes" VALUES(4,'HARB-2','labels','','Light, map','owner',NULL,NULL,'2027-01-04T09:05:00.000Z');
INSERT INTO "changes" VALUES(5,'HARB-9','ideas','2','2, 6','agent',6,NULL,'2027-01-04T14:00:00.000Z');
CREATE TABLE claims (
    task TEXT NOT NULL REFERENCES tasks (id),
    number INTEGER NOT NULL,
    secret_hash TEXT NOT NULL UNIQUE,
    key INTEGER NOT NULL REFERENCES keys (number),
    started_at TEXT NOT NULL,
    ended_at TEXT, active_at TEXT NOT NULL DEFAULT '', end_reason TEXT, active_category TEXT NOT NULL DEFAULT 'active',
    PRIMARY KEY (task, number)
  ) STRICT;
INSERT INTO "claims" VALUES('HARB-1',1,'1e277abbd540e2cc74042e1bb44e556daf8ed9675ffe22f433655a0f161ae67a',1,'2027-01-04T06:00:00.000Z',NULL,'2027-01-04T06:00:00.000Z',NULL,'active');
INSERT INTO "claims" VALUES('HARB-2',1,'4ea92084085e4eefd1cde985acfe02b3b4441ff98d81d345b8efa71e12b68fb4',2,'2027-01-04T08:30:00.000Z',NULL,'2027-01-04T08:30:00.000Z',NULL,'active');
INSERT INTO "claims" VALUES('HARB-3',1,'20ca16b611be397e69f9ec94365f528bb0cff287ad04853a80df0375722239e8',1,'2027-01-04T08:30:00.000Z',NULL,'2027-01-04T08:30:00.000Z',NULL,'review');
INSERT INTO "claims" VALUES('HARB-4',1,'6db0e96c2be1b22c1b3f51b0eaa08f5b3f4766d153d0d2ce5168ae31c8ec099c',1,'2027-01-04T08:30:00.000Z','2027-01-04T08:30:00.000Z','2027-01-04T08:30:00.000Z','moved','done');
CREATE TABLE comments (
    number INTEGER PRIMARY KEY AUTOINCREMENT,
    task TEXT NOT NULL REFERENCES tasks (id),
    text TEXT NOT NULL,
    actor TEXT NOT NULL,
    key INTEGER REFERENCES keys (number),
    claim INTEGER,
    at TEXT NOT NULL
  ) STRICT;
INSERT INTO "comments" VALUES(1,'HARB-1','Zkontroluj kabeláž u majáku.','owner',NULL,NULL,'2027-01-04T08:50:00.000Z');
INSERT INTO "comments" VALUES(2,'HARB-1','Vyměněna pojistka, ještě kontroluji.','agent',1,NULL,'2027-01-04T08:50:00.000Z');
INSERT INTO "comments" VALUES(3,'ANCH-3','Lano objednám v přístavu.','agent',2,NULL,'2027-01-04T08:50:00.000Z');
CREATE TABLE deleted_keys (key_hash TEXT PRIMARY KEY) STRICT;
CREATE TABLE "deletions" (
    row INTEGER PRIMARY KEY AUTOINCREMENT,
    kind TEXT NOT NULL,
    project TEXT,
    actor TEXT NOT NULL,
    at TEXT NOT NULL,
    task TEXT REFERENCES tasks (id)
  ) STRICT;
INSERT INTO "deletions" VALUES(1,'task','HARB','owner','2027-01-04T09:00:00.000Z',NULL);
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
INSERT INTO "handovers" VALUES('HARB-4',1,'It works.','Open it.',1,1,'2027-01-04T08:30:00.000Z',0);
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
INSERT INTO "idea_files" VALUES(1,4,'tides.txt','application/octet-stream',12,NULL,NULL,0,'owner',NULL,NULL,'2027-01-04T11:00:00.000Z');
INSERT INTO "idea_files" VALUES(2,6,'horn.txt','application/octet-stream',5,NULL,NULL,0,'agent',5,NULL,'2027-01-04T13:00:00.000Z');
CREATE TABLE idea_ideas (
    first INTEGER NOT NULL REFERENCES ideas (number),
    second INTEGER NOT NULL REFERENCES ideas (number),
    actor TEXT NOT NULL,
    key INTEGER REFERENCES keys (number),
    at TEXT NOT NULL,
    PRIMARY KEY (first, second),
    CHECK (first < second)
  ) STRICT;
INSERT INTO "idea_ideas" VALUES(1,6,'agent',6,'2027-01-04T14:00:00.000Z');
INSERT INTO "idea_ideas" VALUES(4,5,'agent',6,'2027-01-04T14:00:00.000Z');
CREATE TABLE idea_notes (
    number INTEGER PRIMARY KEY AUTOINCREMENT,
    idea INTEGER NOT NULL REFERENCES ideas (number),
    text TEXT NOT NULL,
    actor TEXT NOT NULL,
    key INTEGER REFERENCES keys (number),
    at TEXT NOT NULL
  ) STRICT;
INSERT INTO "idea_notes" VALUES(1,6,'Ozvěna od skladiště je silná.','agent',6,'2027-01-04T14:00:00.000Z');
INSERT INTO "idea_notes" VALUES(2,4,'Compare with the almanac.','agent',6,'2027-01-04T14:00:00.000Z');
CREATE TABLE idea_projects (
    idea INTEGER NOT NULL REFERENCES ideas (number),
    project TEXT NOT NULL REFERENCES projects (key),
    actor TEXT NOT NULL,
    key INTEGER REFERENCES keys (number),
    at TEXT NOT NULL,
    PRIMARY KEY (idea, project)
  ) STRICT;
INSERT INTO "idea_projects" VALUES(6,'HARB','agent',6,'2027-01-04T14:00:00.000Z');
CREATE TABLE idea_tags (
    idea INTEGER NOT NULL REFERENCES ideas (number),
    tag TEXT NOT NULL,
    folded TEXT NOT NULL,
    actor TEXT NOT NULL,
    key INTEGER REFERENCES keys (number),
    at TEXT NOT NULL,
    PRIMARY KEY (idea, folded)
  ) STRICT;
INSERT INTO "idea_tags" VALUES(6,'Akustika','akustika','agent',6,'2027-01-04T14:00:00.000Z');
INSERT INTO "idea_tags" VALUES(6,'fog','fog','agent',6,'2027-01-04T14:00:00.000Z');
INSERT INTO "idea_tags" VALUES(3,'cartography','cartography','agent',6,'2027-01-04T14:00:00.000Z');
CREATE TABLE idea_tasks (
    idea INTEGER NOT NULL REFERENCES ideas (number),
    task TEXT NOT NULL REFERENCES tasks (id),
    actor TEXT NOT NULL,
    key INTEGER REFERENCES keys (number),
    claim INTEGER,
    at TEXT NOT NULL,
    PRIMARY KEY (idea, task)
  ) STRICT;
INSERT INTO "idea_tasks" VALUES(2,'HARB-9','owner',NULL,NULL,'2027-01-04T10:00:00.000Z');
INSERT INTO "idea_tasks" VALUES(6,'HARB-10','owner',NULL,NULL,'2027-01-04T13:00:00.000Z');
INSERT INTO "idea_tasks" VALUES(6,'HARB-9','agent',6,NULL,'2027-01-04T14:00:00.000Z');
CREATE TABLE idea_titles (
    number INTEGER PRIMARY KEY AUTOINCREMENT,
    idea INTEGER NOT NULL REFERENCES ideas (number),
    url TEXT NOT NULL,
    state TEXT NOT NULL CHECK (state IN ('waiting', 'done', 'failed')),
    title TEXT,
    at TEXT,
    UNIQUE (idea, url)
  ) STRICT;
INSERT INTO "idea_titles" VALUES(1,1,'https://example.com/bells','failed',NULL,'2027-01-04T12:00:00.000Z');
INSERT INTO "idea_titles" VALUES(3,1,'https://example.com/foundry','failed',NULL,'2027-01-04T12:00:00.000Z');
INSERT INTO "idea_titles" VALUES(4,3,'https://example.com/old-map','failed',NULL,'2027-01-04T12:00:00.000Z');
INSERT INTO "idea_titles" VALUES(5,4,'https://example.com/tides','failed',NULL,'2027-01-04T12:00:00.000Z');
INSERT INTO "idea_titles" VALUES(6,4,'http://example.org/harbor','failed',NULL,'2027-01-04T12:00:00.000Z');
INSERT INTO "idea_titles" VALUES(7,5,'http://a.test/buoys','done','Buoy colors','2027-01-04T12:00:00.000Z');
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
INSERT INTO "idea_versions" VALUES(1,1,'Zvon na molo','[{"url":"https://example.com/bells","label":""}]','owner',NULL,NULL,'2027-01-04T10:00:00.000Z');
INSERT INTO "idea_versions" VALUES(1,2,'Zvon na přístavní molo','[{"url":"https://example.com/bells","label":""}]','owner',NULL,NULL,'2027-01-04T11:00:00.000Z');
INSERT INTO "idea_versions" VALUES(6,1,'Fog horn test','[]','agent',5,NULL,'2027-01-04T13:00:00.000Z');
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
INSERT INTO "ideas" VALUES(1,'Zvon na přístavní molo','[{"url":"https://example.com/bells","label":""},{"url":"https://example.com/bells","label":"Again"},{"url":"https://example.com/foundry","label":"Foundry"}]',3,NULL,'owner',NULL,NULL,'2027-01-04T10:00:00.000Z');
INSERT INTO "ideas" VALUES(2,'# Tide clock

The old one is slow.','[]',1,NULL,'owner',NULL,NULL,'2027-01-04T10:00:00.000Z');
INSERT INTO "ideas" VALUES(3,'','[{"url":"https://example.com/old-map","label":""}]',1,'2027-01-04T10:00:00.000Z','owner',NULL,NULL,'2027-01-04T10:00:00.000Z');
INSERT INTO "ideas" VALUES(4,'Tide tables','[{"url":"https://example.com/tides","label":""},{"url":"http://example.org/harbor","label":""}]',1,NULL,'owner',NULL,NULL,'2027-01-04T11:00:00.000Z');
INSERT INTO "ideas" VALUES(5,'Paint the buoys again','[{"url":"http://a.test/buoys","label":"Colors"}]',1,NULL,'agent',4,NULL,'2027-01-04T12:00:00.000Z');
INSERT INTO "ideas" VALUES(6,'Fog horn test at noon','[]',2,NULL,'agent',5,NULL,'2027-01-04T13:00:00.000Z');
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
INSERT INTO "images" VALUES(1,'HARB-1','pier.png','image/png',110,20,20,1,'owner',NULL,NULL,'2027-01-04T12:00:00.000Z');
CREATE TABLE keys (
    number INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL UNIQUE COLLATE NOCASE,
    key_hash TEXT NOT NULL UNIQUE,
    created_at TEXT NOT NULL,
    revoked_at TEXT
  ) STRICT;
INSERT INTO "keys" VALUES(1,'Claude','0ed08221171a44003f7fb1acfebf34570c56f72a9d5d21f7aa2278be77f01a65','2027-01-04T06:00:00.000Z',NULL);
INSERT INTO "keys" VALUES(2,'Codex','c7d9b8d62e9124f7908ade9378f174e8d97937ed69f15d66fb398c17596234a7','2027-01-04T06:00:00.000Z',NULL);
INSERT INTO "keys" VALUES(3,'Antigravity','d3ffbc81f6b92dbb88acdc3c056cbfdcdf1886f14e9cd898397470283222083f','2027-01-04T09:00:00.000Z',NULL);
INSERT INTO "keys" VALUES(4,'Gemini','f88074d8a4409dedd799016563e7df23796ca948226f46d17a9b2ee137a4f9db','2027-01-04T12:00:00.000Z',NULL);
INSERT INTO "keys" VALUES(5,'Grok','169bbd0b57228ed6167346d36384a2f15147b7e491777d0c44a228e56470a780','2027-01-04T13:00:00.000Z',NULL);
INSERT INTO "keys" VALUES(6,'Mistral','af92d76817e56638e1a774e7f58031efa0fbead8b5a78ebae7fa628cd6ae3055','2027-01-04T14:00:00.000Z',NULL);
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
INSERT INTO "moves" VALUES(1,'HARB-1','ready','owner',NULL,NULL,'2027-01-04T06:00:00.000Z','',NULL);
INSERT INTO "moves" VALUES(2,'HARB-1','active','agent',1,1,'2027-01-04T06:00:00.000Z','',NULL);
INSERT INTO "moves" VALUES(3,'HARB-2','ready','owner',NULL,NULL,'2027-01-04T08:30:00.000Z','',NULL);
INSERT INTO "moves" VALUES(4,'HARB-2','active','agent',2,1,'2027-01-04T08:30:00.000Z','',NULL);
INSERT INTO "moves" VALUES(5,'HARB-3','ready','owner',NULL,NULL,'2027-01-04T08:30:00.000Z','',NULL);
INSERT INTO "moves" VALUES(6,'HARB-3','active','agent',1,1,'2027-01-04T08:30:00.000Z','',NULL);
INSERT INTO "moves" VALUES(7,'HARB-3','review','agent',1,1,'2027-01-04T08:30:00.000Z','',1);
INSERT INTO "moves" VALUES(8,'HARB-4','ready','owner',NULL,NULL,'2027-01-04T08:30:00.000Z','',NULL);
INSERT INTO "moves" VALUES(9,'HARB-4','active','agent',1,1,'2027-01-04T08:30:00.000Z','',NULL);
INSERT INTO "moves" VALUES(10,'HARB-4','review','agent',1,1,'2027-01-04T08:30:00.000Z','',1);
INSERT INTO "moves" VALUES(11,'HARB-4','done','agent',1,1,'2027-01-04T08:30:00.000Z','',NULL);
INSERT INTO "moves" VALUES(12,'HARB-5','ready','owner',NULL,NULL,'2027-01-04T08:30:00.000Z','',NULL);
INSERT INTO "moves" VALUES(13,'HARB-5','completed','owner',NULL,NULL,'2027-01-04T08:30:00.000Z','',NULL);
INSERT INTO "moves" VALUES(16,'ANCH-1','backlog','agent',2,NULL,'2027-01-04T08:50:00.000Z','',NULL);
INSERT INTO "moves" VALUES(17,'ANCH-2','backlog','agent',2,NULL,'2027-01-04T08:50:00.000Z','',NULL);
INSERT INTO "moves" VALUES(18,'HARB-7','backlog','agent',1,NULL,'2027-01-04T08:50:00.000Z','',NULL);
INSERT INTO "moves" VALUES(19,'ANCH-2','ready','agent',1,NULL,'2027-01-04T08:50:00.000Z','',NULL);
INSERT INTO "moves" VALUES(20,'ANCH-3','ready','owner',NULL,NULL,'2027-01-04T08:50:00.000Z','',NULL);
INSERT INTO "moves" VALUES(21,'OLDQ-1','ready','owner',NULL,NULL,'2027-01-04T08:50:00.000Z','',NULL);
INSERT INTO "moves" VALUES(22,'HARB-8','ready','owner',NULL,NULL,'2027-01-04T09:00:00.000Z','',NULL);
INSERT INTO "moves" VALUES(23,'HARB-9','ready','owner',NULL,NULL,'2027-01-04T10:00:00.000Z','',NULL);
INSERT INTO "moves" VALUES(24,'HARB-10','ready','owner',NULL,NULL,'2027-01-04T13:00:00.000Z','',NULL);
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
INSERT INTO "projects" VALUES('HARB','Harbor',10,'2027-01-04T06:00:00.000Z',1,1,NULL,'',NULL,0,'owner',NULL);
INSERT INTO "projects" VALUES('ANCH','Anchor',3,'2027-01-04T06:00:00.000Z',2,1,NULL,'',NULL,0,'owner',NULL);
INSERT INTO "projects" VALUES('OLDQ','Old quay',1,'2027-01-04T06:00:00.000Z',1,2,NULL,'','2027-01-04T08:50:00.000Z',0,'owner',NULL);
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
INSERT INTO "requests" VALUES(5,'save_idea','acd72bd600a77b6a14fd235ae972d3901d4cfbf814c042fb95675ae705dafa6c','da652013e907174931175984fcd3ed05e3615fc1837f1b1eacd14ec19abe0f50','{"idea":6,"version":1,"state":"new","next":"Saved. The next change of the text or the links needs this version. get_idea reads the item."}','2027-01-04T13:00:00.000Z');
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
INSERT INTO "reviews" VALUES('HARB-4',1,'R','approve','[]',2,'2027-01-04T08:30:00.000Z');
CREATE TABLE sessions (
    token_hash TEXT PRIMARY KEY,
    origin TEXT NOT NULL,
    used_at TEXT NOT NULL
  ) STRICT;
INSERT INTO "sessions" VALUES('b52eb99f86e5a462a0098341b675efe8377d07db5acb27ecf80a9ff2e50562ca','http://127.0.0.1:23251','2027-01-04T14:00:00.000Z');
CREATE TABLE settings (name TEXT PRIMARY KEY, value TEXT NOT NULL) STRICT;
INSERT INTO "settings" VALUES('password','dc77f62a3915c98b522118cdca2bdf81:5b39357627d339b096b1169fa8d815027ed3e17e7f3fa1591511b20bdd1cd9ad');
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
INSERT INTO "statuses" VALUES(15,'OLDQ','backlog','Backlog',1,'system',NULL);
INSERT INTO "statuses" VALUES(16,'OLDQ','ready','Ready',1,'system',NULL);
INSERT INTO "statuses" VALUES(17,'OLDQ','active','Active',1,'system',NULL);
INSERT INTO "statuses" VALUES(18,'OLDQ','review','Review',1,'system',NULL);
INSERT INTO "statuses" VALUES(19,'OLDQ','done','Done',1,'system',NULL);
INSERT INTO "statuses" VALUES(20,'OLDQ','completed','Completed',1,'system',NULL);
INSERT INTO "statuses" VALUES(21,'OLDQ','cancelled','Cancelled',1,'system',NULL);
INSERT INTO "statuses" VALUES(22,'HARB','review','Playtest',2,'owner',NULL);
INSERT INTO "statuses" VALUES(23,'ANCH','ready','Brzy',1,'agent',1);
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
INSERT INTO "submissions" VALUES('HARB-3',1,'r1','',1,1,'2027-01-04T08:30:00.000Z',1);
INSERT INTO "submissions" VALUES('HARB-4',1,'r1','',1,1,'2027-01-04T08:30:00.000Z',1);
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
INSERT INTO "tasks" VALUES(1,'HARB-1','HARB','Opravit přístavní světlo','Žárovka na molu bliká.','active','2027-01-04T06:00:00.000Z','2027-01-04T06:00:00.000Z','owner',NULL,'urgent','2027-01-02',0,0,1,'[]',0,'["údržba","Light"]','[]',3);
INSERT INTO "tasks" VALUES(2,'HARB-2','HARB','Show tide times','A table of the week.','active','2027-01-04T08:30:00.000Z','2027-01-04T08:30:00.000Z','owner',NULL,'high','2027-01-08',0,0,1,'[]',0,'["Light","map"]','[]',3);
INSERT INTO "tasks" VALUES(3,'HARB-3','HARB','Sort the berths','','review','2027-01-04T08:30:00.000Z','2027-01-04T08:30:00.000Z','owner',NULL,'low',NULL,0,0,1,'[]',0,'[]','[]',4);
INSERT INTO "tasks" VALUES(4,'HARB-4','HARB','Paint the pier sign','','done','2027-01-04T08:30:00.000Z','2027-01-04T08:30:00.000Z','owner',NULL,'normal','2027-01-12',0,0,1,'[]',0,'[]','[]',5);
INSERT INTO "tasks" VALUES(5,'HARB-5','HARB','Draw the pier map','Include the fuel dock.','completed','2027-01-04T08:30:00.000Z','2027-01-04T08:30:00.000Z','owner',NULL,'high',NULL,0,0,1,'[]',0,'[]','[]',6);
INSERT INTO "tasks" VALUES(7,'ANCH-1','ANCH','Najít zvon','Bronze bell.','backlog','2027-01-04T08:50:00.000Z','2027-01-04T08:50:00.000Z','agent',2,'low',NULL,0,0,1,'[]',0,'["údržba"]','[]',8);
INSERT INTO "tasks" VALUES(8,'ANCH-2','ANCH','Count the buoys','','ready','2027-01-04T08:50:00.000Z','2027-01-04T08:50:00.000Z','agent',2,'high','2027-01-05',0,0,1,'[]',0,'["údržba","night shift"]','[]',23);
INSERT INTO "tasks" VALUES(9,'HARB-7','HARB','Lift the anchor chain','','backlog','2027-01-04T08:50:00.000Z','2027-01-04T08:50:00.000Z','agent',1,'normal','2027-01-31',0,0,1,'[]',0,'[]','[]',1);
INSERT INTO "tasks" VALUES(10,'ANCH-3','ANCH','Koupit nové lano','Staré je roztřepené.','ready','2027-01-04T08:50:00.000Z','2027-01-04T08:50:00.000Z','owner',NULL,'normal',NULL,0,0,1,'[]',0,'["sklad"]','[]',23);
INSERT INTO "tasks" VALUES(11,'OLDQ-1','OLDQ','Sweep the old quay','','ready','2027-01-04T08:50:00.000Z','2027-01-04T08:50:00.000Z','owner',NULL,'urgent','2027-01-04',0,0,1,'[]',0,'[]','[]',16);
INSERT INTO "tasks" VALUES(12,'HARB-8','HARB','Check the ropes','','ready','2027-01-04T09:00:00.000Z','2027-01-04T09:00:00.000Z','owner',NULL,'normal',NULL,0,0,1,'[]',0,'[]','[]',2);
INSERT INTO "tasks" VALUES(13,'HARB-9','HARB','Repair the tide clock','','ready','2027-01-04T10:00:00.000Z','2027-01-04T10:00:00.000Z','owner',NULL,'normal',NULL,0,0,1,'[]',0,'[]','[]',2);
INSERT INTO "tasks" VALUES(14,'HARB-10','HARB','Test the fog horn','','ready','2027-01-04T13:00:00.000Z','2027-01-04T13:00:00.000Z','owner',NULL,'normal',NULL,0,0,1,'[]',0,'[]','[]',2);
CREATE TABLE time_entries (
    number INTEGER PRIMARY KEY AUTOINCREMENT,
    task TEXT NOT NULL REFERENCES tasks (id),
    kind TEXT NOT NULL,
    key INTEGER REFERENCES keys (number),
    claim INTEGER,
    started_at TEXT NOT NULL,
    ended_at TEXT
  ) STRICT;
INSERT INTO "time_entries" VALUES(1,'HARB-4','waiting',NULL,NULL,'2027-01-04T08:30:00.000Z',NULL);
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
INSERT INTO "views" VALUES(1,'Urgent everywhere','board','"all"','{"priorities":["urgent"]}',NULL,'owner',NULL,'priority');
INSERT INTO "views" VALUES(2,'Harbor by due','list','{"projects":["HARB"]}','{}','{"by":"due","descending":false}','owner',NULL,NULL);
INSERT INTO "views" VALUES(3,'Údržba','board','{"workspaces":[1]}','{"labels":["údržba"]}','{"by":"title","descending":true}','agent',3,NULL);
INSERT INTO "views" VALUES(4,'All tasks','list','"all"','{}',NULL,'agent',3,NULL);
INSERT INTO "views" VALUES(5,'Two boards','board','{"projects":["HARB","ANCH"]}','{}',NULL,'agent',3,NULL);
INSERT INTO "views" VALUES(6,'By label','board','"all"','{}',NULL,'owner',NULL,'label');
CREATE TABLE workspaces (
    number INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    position INTEGER NOT NULL,
    archived_at TEXT
  , actor TEXT NOT NULL DEFAULT 'owner', actor_key INTEGER REFERENCES keys (number)) STRICT;
INSERT INTO "workspaces" VALUES(1,'General',1,NULL,'system',NULL);
INSERT INTO "workspaces" VALUES(2,'Dílna',2,NULL,'owner',NULL);
CREATE VIRTUAL TABLE idea_search USING fts5(
    text, idea UNINDEXED, tokenize = 'unicode61 remove_diacritics 2'
  );
INSERT INTO idea_search (idea_search, rank) VALUES ('secure-delete', 1);
INSERT INTO idea_search (rowid, text, idea) VALUES(4,'Zvon na přístavní molo
https://example.com/bells
https://example.com/bells
https://example.com/foundry',1);
INSERT INTO idea_search (rowid, text, idea) VALUES(5,'',1);
INSERT INTO idea_search (rowid, text, idea) VALUES(6,'Ozvěna od skladiště je silná.',6);
INSERT INTO idea_search (rowid, text, idea) VALUES(8,'# Tide clock

The old one is slow.',2);
INSERT INTO idea_search (rowid, text, idea) VALUES(9,'',2);
INSERT INTO idea_search (rowid, text, idea) VALUES(10,'Compare with the almanac.',4);
INSERT INTO idea_search (rowid, text, idea) VALUES(12,'
https://example.com/old-map',3);
INSERT INTO idea_search (rowid, text, idea) VALUES(13,'cartography',3);
INSERT INTO idea_search (rowid, text, idea) VALUES(16,'Tide tables
https://example.com/tides
http://example.org/harbor',4);
INSERT INTO idea_search (rowid, text, idea) VALUES(17,'tides.txt',4);
INSERT INTO idea_search (rowid, text, idea) VALUES(20,'Paint the buoys again
http://a.test/buoys',5);
INSERT INTO idea_search (rowid, text, idea) VALUES(21,'Buoy colors',5);
INSERT INTO idea_search (rowid, text, idea) VALUES(24,'Fog horn test at noon',6);
INSERT INTO idea_search (rowid, text, idea) VALUES(25,'horn.txt
Akustika
fog',6);
CREATE VIRTUAL TABLE search USING fts5(
    text, task UNINDEXED, tokenize = 'unicode61 remove_diacritics 2'
  );
INSERT INTO search (search, rank) VALUES ('secure-delete', 1);
INSERT INTO search (rowid, text, task) VALUES(8,'Opravit přístavní světlo
Žárovka na molu bliká.',1);
INSERT INTO search (rowid, text, task) VALUES(9,'Zkontroluj kabeláž u majáku.',1);
INSERT INTO search (rowid, text, task) VALUES(10,'pier.png',1);
INSERT INTO search (rowid, text, task) VALUES(16,'Show tide times
A table of the week.',2);
INSERT INTO search (rowid, text, task) VALUES(17,'Vyměněna pojistka, ještě kontroluji.',1);
INSERT INTO search (rowid, text, task) VALUES(24,'Sort the berths
',3);
INSERT INTO search (rowid, text, task) VALUES(25,'Lano objednám v přístavu.',10);
INSERT INTO search (rowid, text, task) VALUES(32,'Paint the pier sign
',4);
INSERT INTO search (rowid, text, task) VALUES(40,'Draw the pier map
Include the fuel dock.',5);
INSERT INTO search (rowid, text, task) VALUES(56,'Najít zvon
Bronze bell.',7);
INSERT INTO search (rowid, text, task) VALUES(64,'Count the buoys
',8);
INSERT INTO search (rowid, text, task) VALUES(72,'Lift the anchor chain
',9);
INSERT INTO search (rowid, text, task) VALUES(80,'Koupit nové lano
Staré je roztřepené.',10);
INSERT INTO search (rowid, text, task) VALUES(88,'Sweep the old quay
',11);
INSERT INTO search (rowid, text, task) VALUES(96,'Check the ropes
',12);
INSERT INTO search (rowid, text, task) VALUES(104,'Repair the tide clock
',13);
INSERT INTO search (rowid, text, task) VALUES(112,'Test the fog horn
',14);
DELETE FROM "sqlite_sequence";
INSERT INTO "sqlite_sequence" VALUES('time_entries',1);
INSERT INTO "sqlite_sequence" VALUES('workspaces',2);
INSERT INTO "sqlite_sequence" VALUES('deletions',1);
INSERT INTO "sqlite_sequence" VALUES('statuses',23);
INSERT INTO "sqlite_sequence" VALUES('keys',6);
INSERT INTO "sqlite_sequence" VALUES('tasks',14);
INSERT INTO "sqlite_sequence" VALUES('moves',24);
INSERT INTO "sqlite_sequence" VALUES('changes',5);
INSERT INTO "sqlite_sequence" VALUES('comments',3);
INSERT INTO "sqlite_sequence" VALUES('views',6);
INSERT INTO "sqlite_sequence" VALUES('ideas',6);
INSERT INTO "sqlite_sequence" VALUES('idea_files',2);
INSERT INTO "sqlite_sequence" VALUES('idea_titles',7);
INSERT INTO "sqlite_sequence" VALUES('images',1);
INSERT INTO "sqlite_sequence" VALUES('idea_notes',2);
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
PRAGMA user_version = 18;
