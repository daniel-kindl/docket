import {
  closeSync,
  existsSync,
  fsyncSync,
  openSync,
  readFileSync,
  renameSync,
  rmSync,
} from 'node:fs';
import { dirname, join } from 'node:path';
import Database from 'better-sqlite3';

export type Db = Database.Database;

/** Each entry updates the database by one version. Never change an entry that was released. */
const MIGRATIONS = [
  `
  CREATE TABLE settings (name TEXT PRIMARY KEY, value TEXT NOT NULL) STRICT;
  CREATE TABLE login_failures (at TEXT NOT NULL) STRICT;
  CREATE TABLE sessions (
    token_hash TEXT PRIMARY KEY,
    origin TEXT NOT NULL,
    used_at TEXT NOT NULL
  ) STRICT;

  CREATE TABLE keys (
    number INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL UNIQUE COLLATE NOCASE,
    key_hash TEXT NOT NULL UNIQUE,
    created_at TEXT NOT NULL,
    revoked_at TEXT
  ) STRICT;

  CREATE TABLE projects (
    key TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    last_number INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL
  ) STRICT;

  -- In each table, an actor is a kind and, for an agent, the number of its key.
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
  CREATE INDEX tasks_by_category ON tasks (category, created_at, row);
  CREATE INDEX tasks_by_project ON tasks (project);

  CREATE TABLE claims (
    task TEXT NOT NULL REFERENCES tasks (id),
    number INTEGER NOT NULL,
    secret_hash TEXT NOT NULL UNIQUE,
    key INTEGER NOT NULL REFERENCES keys (number),
    started_at TEXT NOT NULL,
    ended_at TEXT,
    PRIMARY KEY (task, number)
  ) STRICT;
  CREATE UNIQUE INDEX one_claim ON claims (task) WHERE ended_at IS NULL;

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

  CREATE TABLE handovers (
    task TEXT PRIMARY KEY REFERENCES tasks (id),
    summary TEXT NOT NULL,
    how_to_check TEXT NOT NULL,
    key INTEGER NOT NULL REFERENCES keys (number),
    claim INTEGER NOT NULL,
    at TEXT NOT NULL
  ) STRICT;

  CREATE TABLE moves (
    row INTEGER PRIMARY KEY AUTOINCREMENT,
    task TEXT NOT NULL REFERENCES tasks (id),
    category TEXT NOT NULL,
    actor TEXT NOT NULL,
    key INTEGER REFERENCES keys (number),
    claim INTEGER,
    at TEXT NOT NULL
  ) STRICT;
  CREATE INDEX moves_by_task ON moves (task, row);
  `,
  `
  ALTER TABLE tasks ADD COLUMN priority TEXT NOT NULL DEFAULT 'normal';
  ALTER TABLE tasks ADD COLUMN due TEXT;

  -- The last activity of a claim (SPEC.md, R-021), and why it ended.
  ALTER TABLE claims ADD COLUMN active_at TEXT NOT NULL DEFAULT '';
  ALTER TABLE claims ADD COLUMN end_reason TEXT;
  UPDATE claims SET active_at = max(
    started_at,
    coalesce((SELECT max(submissions.at) FROM submissions
      WHERE submissions.task = claims.task AND claim = claims.number), ''),
    coalesce((SELECT max(reviews.at) FROM reviews
      JOIN submissions ON submissions.task = reviews.task AND submissions.number = submission
      WHERE reviews.task = claims.task AND claim = claims.number), '')
  );

  -- What an agent leaves for the next one. The last note of a claim can be its release.
  CREATE TABLE notes (
    row INTEGER PRIMARY KEY AUTOINCREMENT,
    task TEXT NOT NULL REFERENCES tasks (id),
    kind TEXT NOT NULL,
    text TEXT NOT NULL,
    key INTEGER NOT NULL REFERENCES keys (number),
    claim INTEGER NOT NULL,
    at TEXT NOT NULL
  ) STRICT;
  CREATE INDEX notes_by_task ON notes (task, row);
  `,
  `
  -- A question to the owner, from an agent or from Docket. It is open until it has an end.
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
  CREATE UNIQUE INDEX one_question ON questions (task) WHERE ended_at IS NULL;

  -- The comment or the reason of a move, and the review that caused it. Until now, each request
  -- for changes caused exactly one move by the system.
  ALTER TABLE moves ADD COLUMN note TEXT NOT NULL DEFAULT '';
  ALTER TABLE moves ADD COLUMN submission INTEGER;
  UPDATE moves SET submission = failed.submission
  FROM (
    SELECT task, submission, row_number() OVER (PARTITION BY task ORDER BY submission) AS place
    FROM reviews WHERE outcome = 'request_changes'
  ) AS failed
  JOIN (
    SELECT row, task, row_number() OVER (PARTITION BY task ORDER BY row) AS place
    FROM moves WHERE actor = 'system'
  ) AS caused ON caused.task = failed.task AND caused.place = failed.place
  WHERE moves.row = caused.row;

  ALTER TABLE tasks ADD COLUMN returned INTEGER NOT NULL DEFAULT 0;
  -- The requests for changes since the last approval.
  ALTER TABLE tasks ADD COLUMN failed_reviews INTEGER NOT NULL DEFAULT 0;
  UPDATE tasks SET failed_reviews = (
    SELECT count(*) FROM reviews
    WHERE reviews.task = tasks.id AND submission > coalesce(
      (SELECT max(submission) FROM reviews AS approvals
       WHERE approvals.task = tasks.id AND outcome = 'approve'), 0)
  );

  -- A task that was sent back can be handed over again.
  ALTER TABLE handovers RENAME TO old_handovers;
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
  INSERT INTO handovers (task, submission, summary, how_to_check, key, claim, at)
    SELECT task, (SELECT max(number) FROM submissions WHERE submissions.task = old_handovers.task),
      summary, how_to_check, key, claim, at
    FROM old_handovers;
  DROP TABLE old_handovers;
  `,
  `
  ALTER TABLE tasks ADD COLUMN version INTEGER NOT NULL DEFAULT 1;
  -- Lists as JSON. The ID of a checklist item is never used again.
  ALTER TABLE tasks ADD COLUMN checklist TEXT NOT NULL DEFAULT '[]';
  ALTER TABLE tasks ADD COLUMN last_item INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE tasks ADD COLUMN labels TEXT NOT NULL DEFAULT '[]';
  ALTER TABLE tasks ADD COLUMN links TEXT NOT NULL DEFAULT '[]';

  CREATE TABLE blockers (
    task TEXT NOT NULL REFERENCES tasks (id),
    blocker TEXT NOT NULL REFERENCES tasks (id),
    PRIMARY KEY (task, blocker)
  ) STRICT;
  CREATE INDEX blockers_by_blocker ON blockers (blocker);

  -- The history of the fields. The moves have the history of the category.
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
  CREATE INDEX changes_by_task ON changes (task, row);

  -- The results of calls with a request_id (SPEC.md, R-016). They contain no text of a task.
  CREATE TABLE requests (
    key INTEGER NOT NULL REFERENCES keys (number),
    tool TEXT NOT NULL,
    request_hash TEXT NOT NULL,
    input_hash TEXT NOT NULL,
    result TEXT NOT NULL,
    at TEXT NOT NULL,
    PRIMARY KEY (key, tool, request_hash)
  ) STRICT;

  UPDATE moves SET submission = (
    SELECT min(number) FROM submissions
    WHERE submissions.task = moves.task AND submissions.claim = moves.claim
      AND submissions.at = moves.at
      -- A review that moved the task back was about an earlier submission.
      AND submissions.number > coalesce((
        SELECT max(earlier.submission) FROM moves AS earlier
        WHERE earlier.task = moves.task AND earlier.row < moves.row AND earlier.category <> 'review'
      ), 0)
  ) WHERE category = 'review';
  CREATE TABLE deletions (
    row INTEGER PRIMARY KEY AUTOINCREMENT,
    kind TEXT NOT NULL,
    project TEXT NOT NULL REFERENCES projects (key),
    actor TEXT NOT NULL,
    at TEXT NOT NULL
  ) STRICT;
  `,
  `
  -- The number of a comment or an image is never used again.
  CREATE TABLE comments (
    number INTEGER PRIMARY KEY AUTOINCREMENT,
    task TEXT NOT NULL REFERENCES tasks (id),
    text TEXT NOT NULL,
    actor TEXT NOT NULL,
    key INTEGER REFERENCES keys (number),
    claim INTEGER,
    at TEXT NOT NULL
  ) STRICT;
  CREATE INDEX comments_by_task ON comments (task, number);

  -- The bytes are in the folder of the files, under this number.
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
  CREATE INDEX images_by_task ON images (task, number);

  -- One-time addresses (SPEC.md, R-058): for the upload of a new image or the download of one.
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

  -- The task that lost a comment or an image. A deleted task has none.
  ALTER TABLE deletions ADD COLUMN task TEXT REFERENCES tasks (id);

  -- The last change of the task before the hand-over. It gives the order when the times do not.
  ALTER TABLE handovers ADD COLUMN last_change INTEGER NOT NULL DEFAULT 0;
  UPDATE handovers SET last_change = coalesce(
    (SELECT max(row) FROM changes
     WHERE changes.task = handovers.task AND changes.at <= handovers.at), 0);
  `,
  `
  -- What GitHub said last about each pull request that a task links or that was submitted.
  CREATE TABLE pulls (
    number INTEGER PRIMARY KEY AUTOINCREMENT,
    address TEXT NOT NULL UNIQUE COLLATE NOCASE,
    title TEXT NOT NULL,
    state TEXT NOT NULL,
    head TEXT NOT NULL,
    checks TEXT NOT NULL
  ) STRICT;
  CREATE TABLE task_pulls (
    task TEXT NOT NULL REFERENCES tasks (id),
    pull INTEGER NOT NULL REFERENCES pulls (number),
    place INTEGER NOT NULL,
    PRIMARY KEY (task, pull)
  ) STRICT;
  CREATE INDEX task_pulls_by_pull ON task_pulls (pull);
  -- The commit of each pull request that a submission hands in.
  CREATE TABLE submission_pulls (
    task TEXT NOT NULL,
    submission INTEGER NOT NULL,
    pull INTEGER NOT NULL REFERENCES pulls (number),
    place INTEGER NOT NULL,
    head TEXT NOT NULL,
    PRIMARY KEY (task, submission, pull),
    FOREIGN KEY (task, submission) REFERENCES submissions (task, number)
  ) STRICT;
  CREATE INDEX submission_pulls_by_pull ON submission_pulls (pull);

  -- Whether a submission can still be reviewed and handed over (SPEC.md, R-023). Until now, a task
  -- came to Review only with a new submission.
  ALTER TABLE submissions ADD COLUMN valid INTEGER NOT NULL DEFAULT 1;
  UPDATE submissions SET valid = 0
  WHERE task IN (SELECT id FROM tasks WHERE category NOT IN ('review', 'done', 'completed'))
    OR number < (SELECT max(number) FROM submissions AS later WHERE later.task = submissions.task);
  `,
  `
  -- Time that passed (SPEC.md, R-031 and R-032). Only waiting and the timer can be open.
  CREATE TABLE time_entries (
    number INTEGER PRIMARY KEY AUTOINCREMENT,
    task TEXT NOT NULL REFERENCES tasks (id),
    kind TEXT NOT NULL,
    key INTEGER REFERENCES keys (number),
    claim INTEGER,
    started_at TEXT NOT NULL,
    ended_at TEXT
  ) STRICT;
  CREATE INDEX time_entries_by_task ON time_entries (task, started_at);
  CREATE INDEX time_entries_by_end ON time_entries (ended_at);
  CREATE UNIQUE INDEX one_timer ON time_entries (kind) WHERE kind = 'timer' AND ended_at IS NULL;
  CREATE UNIQUE INDEX one_waiting ON time_entries (task) WHERE kind = 'waiting' AND ended_at IS NULL;

  -- The category since the last activity of the claim. Until now, the activities were not stored,
  -- so the time before the last one is not known.
  ALTER TABLE claims ADD COLUMN active_category TEXT NOT NULL DEFAULT 'active';
  UPDATE claims SET active_category = 'review'
  WHERE task IN (SELECT id FROM tasks WHERE category = 'review');
  INSERT INTO time_entries (task, kind, started_at)
    SELECT tasks.id, 'waiting', coalesce(questions.at, since)
    FROM tasks LEFT JOIN questions ON questions.task = tasks.id AND questions.ended_at IS NULL
    WHERE category = 'done' OR questions.number IS NOT NULL;
  `,
  `
  CREATE TABLE workspaces (
    number INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    position INTEGER NOT NULL,
    archived_at TEXT
  ) STRICT;
  INSERT INTO workspaces (name, position) VALUES ('General', 1);

  -- SQLite adds a reference only with NULL as its default. Each project has a workspace.
  ALTER TABLE projects ADD COLUMN workspace INTEGER REFERENCES workspaces (number);
  ALTER TABLE projects ADD COLUMN position INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE projects ADD COLUMN repository TEXT;
  ALTER TABLE projects ADD COLUMN description TEXT NOT NULL DEFAULT '';
  ALTER TABLE projects ADD COLUMN archived_at TEXT;
  ALTER TABLE projects ADD COLUMN agents_complete INTEGER NOT NULL DEFAULT 0;
  UPDATE projects SET workspace = 1, position = ordered.place
  FROM (
    SELECT key, row_number() OVER (ORDER BY name COLLATE NOCASE, key) AS place FROM projects
  ) AS ordered
  WHERE ordered.key = projects.key;

  -- An entry of a deletion stays when its project goes, without the key (SPEC.md, R-006).
  CREATE TABLE new_deletions (
    row INTEGER PRIMARY KEY AUTOINCREMENT,
    kind TEXT NOT NULL,
    project TEXT,
    actor TEXT NOT NULL,
    at TEXT NOT NULL,
    task TEXT REFERENCES tasks (id)
  ) STRICT;
  INSERT INTO new_deletions (row, kind, project, actor, at, task)
    SELECT row, kind, project, actor, at, task FROM deletions;
  DROP TABLE deletions;
  ALTER TABLE new_deletions RENAME TO deletions;

  -- A task ID is never used again, so neither is the key of a deleted project that had a task.
  CREATE TABLE deleted_keys (key_hash TEXT PRIMARY KEY) STRICT;
  `,
  `
  -- Who created a workspace, a project or a status. Until now, only the owner and agents could,
  -- and it was not recorded which. Docket itself made the first workspace.
  ALTER TABLE workspaces ADD COLUMN actor TEXT NOT NULL DEFAULT 'owner';
  ALTER TABLE workspaces ADD COLUMN actor_key INTEGER REFERENCES keys (number);
  ALTER TABLE projects ADD COLUMN actor TEXT NOT NULL DEFAULT 'owner';
  ALTER TABLE projects ADD COLUMN actor_key INTEGER REFERENCES keys (number);
  UPDATE workspaces SET actor = 'system' WHERE number = 1;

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
  CREATE INDEX statuses_by_project ON statuses (project, category, position);
  WITH first (place, category, name) AS (VALUES
    (1, 'backlog', 'Backlog'), (2, 'ready', 'Ready'), (3, 'active', 'Active'),
    (4, 'review', 'Review'), (5, 'done', 'Done'), (6, 'completed', 'Completed'),
    (7, 'cancelled', 'Cancelled'))
  INSERT INTO statuses (project, category, name, position, actor)
    SELECT projects.key, first.category, first.name, 1, 'system' FROM projects, first
    ORDER BY projects.rowid, first.place;

  -- SQLite adds a reference only with NULL as its default. Each task has a status.
  ALTER TABLE tasks ADD COLUMN status INTEGER REFERENCES statuses (number);
  UPDATE tasks SET status = (
    SELECT number FROM statuses
    WHERE statuses.project = tasks.project AND statuses.category = tasks.category
  );
  CREATE INDEX tasks_by_status ON tasks (status);
  `,
  `
  -- The words that find searches: one entry for the title and description of a task, one for each
  -- comment and one for each file name of an image. The rowid is the number of the source times 8
  -- plus its kind (task 0, comment 1, image 2), so that an entry is found without a scan.
  CREATE VIRTUAL TABLE search USING fts5(
    text, task UNINDEXED, tokenize = 'unicode61 remove_diacritics 2'
  );
  -- secure_delete alone leaves deleted words in the index (SPEC.md, R-006).
  INSERT INTO search (search, rank) VALUES ('secure-delete', 1);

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

  INSERT INTO search (rowid, text, task)
    SELECT row * 8, title || char(10) || description, row FROM tasks;
  INSERT INTO search (rowid, text, task)
    SELECT comments.number * 8 + 1, comments.text, tasks.row
    FROM comments JOIN tasks ON tasks.id = comments.task;
  INSERT INTO search (rowid, text, task)
    SELECT images.number * 8 + 2, images.name, tasks.row
    FROM images JOIN tasks ON tasks.id = images.task;
  `,
  `
  -- Saved views (SPEC.md, R-034). Scope, filter and sort are JSON. A filter keeps the number of a
  -- key, not its name. What a view names can be deleted later.
  CREATE TABLE views (
    number INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    layout TEXT NOT NULL,
    scope TEXT NOT NULL,
    filter TEXT NOT NULL,
    sort TEXT,
    actor TEXT NOT NULL,
    actor_key INTEGER REFERENCES keys (number)
  ) STRICT;
  `,
  `
  -- What the board of a view is grouped by (SPEC.md, R-035). Null is by status or category.
  ALTER TABLE views ADD COLUMN grouped_by TEXT;
  `,
  `
  -- The Dump (SPEC.md, R-045 to R-049). Links are JSON. Each change of the text or the links keeps
  -- what was before, with who changed it and when.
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
  -- The text and the links of this version, and the change that replaced them.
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
  CREATE INDEX idea_tasks_by_task ON idea_tasks (task, idea);
  `,
  `
  -- The files of the items of the Dump (SPEC.md, R-047). The number is never used again. Only an
  -- image has a width and a height.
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
  CREATE INDEX idea_files_by_idea ON idea_files (idea, number);
  `,
  `
  -- The titles of the linked pages of the items (SPEC.md, R-051), one row for each address of an
  -- item. A title is no part of the links, of their version or of their history. The number is
  -- never used again, so a title cannot reach a link that was removed and added again. The links
  -- that are there already wait too.
  CREATE TABLE idea_titles (
    number INTEGER PRIMARY KEY AUTOINCREMENT,
    idea INTEGER NOT NULL REFERENCES ideas (number),
    url TEXT NOT NULL,
    state TEXT NOT NULL CHECK (state IN ('waiting', 'done', 'failed')),
    title TEXT,
    at TEXT,
    UNIQUE (idea, url)
  ) STRICT;
  CREATE INDEX idea_titles_waiting ON idea_titles (number) WHERE state = 'waiting';
  INSERT OR IGNORE INTO idea_titles (idea, url, state)
    SELECT ideas.number, link.value ->> 'url', 'waiting'
    FROM ideas, json_each(ideas.links) AS link
    ORDER BY ideas.number, link.key;
  `,
  `
  -- A one-time address is for a task or its image, for an item of the Dump, for a file of an item,
  -- or, with none of them, for the upload of a new item (SPEC.md, R-058). The open ones stay.
  CREATE TABLE new_addresses (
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
  INSERT INTO new_addresses (token_hash, key, task, image, name, size, claim, at)
    SELECT token_hash, key, task, image, name, size, claim, at FROM addresses;
  DROP TABLE addresses;
  ALTER TABLE new_addresses RENAME TO addresses;
  `,
  `
  -- What agents add to the items of the Dump (SPEC.md, R-050). The relations to tasks stay in
  -- idea_tasks. A tag is the same without its capital letters.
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
  CREATE INDEX idea_notes_by_idea ON idea_notes (idea, number);
  CREATE TABLE idea_projects (
    idea INTEGER NOT NULL REFERENCES ideas (number),
    project TEXT NOT NULL REFERENCES projects (key),
    actor TEXT NOT NULL,
    key INTEGER REFERENCES keys (number),
    at TEXT NOT NULL,
    PRIMARY KEY (idea, project)
  ) STRICT;
  CREATE INDEX idea_projects_by_project ON idea_projects (project);
  -- One row for two items, so that the relation is the same from both sides.
  CREATE TABLE idea_ideas (
    first INTEGER NOT NULL REFERENCES ideas (number),
    second INTEGER NOT NULL REFERENCES ideas (number),
    actor TEXT NOT NULL,
    key INTEGER REFERENCES keys (number),
    at TEXT NOT NULL,
    PRIMARY KEY (first, second),
    CHECK (first < second)
  ) STRICT;
  CREATE INDEX idea_ideas_by_second ON idea_ideas (second);
  `,
  `
  -- The words that find searches in the items of the Dump, in an index of its own, so that a search
  -- of the tasks has no more to read. It has what an item has now, and no earlier version. The rowid
  -- is a number times 4 plus the kind of the entry: 0 for the text and the addresses of an item, 1
  -- for its page titles, file names and tags, and 2 for one note. A change then writes a short entry
  -- only, however many notes the item has.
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
  CREATE VIRTUAL TABLE idea_search USING fts5(
    text, idea UNINDEXED, tokenize = 'unicode61 remove_diacritics 2'
  );
  -- secure_delete alone leaves deleted words in the index (SPEC.md, R-006).
  INSERT INTO idea_search (idea_search, rank) VALUES ('secure-delete', 1);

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

  INSERT INTO idea_search (rowid, text, idea) SELECT idea * 4 + kind, words, idea FROM idea_words;
  INSERT INTO idea_search (rowid, text, idea) SELECT number * 4 + 2, text, idea FROM idea_notes;
  `,
  `
  -- The milestones of the projects (SPEC.md, R-038). A number is never used again. A milestone has
  -- one of a target date and a horizon.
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
  CREATE INDEX milestones_by_project ON milestones (project);
  ALTER TABLE tasks ADD COLUMN milestone INTEGER REFERENCES milestones (number);
  -- With the category, the progress is counted from the index alone.
  CREATE INDEX tasks_by_milestone ON tasks (milestone, category);

  -- The words of the name and the description. The rowid is the number of the milestone.
  CREATE VIRTUAL TABLE milestone_search USING fts5(
    text, tokenize = 'unicode61 remove_diacritics 2'
  );
  -- secure_delete alone leaves deleted words in the index (SPEC.md, R-006).
  INSERT INTO milestone_search (milestone_search, rank) VALUES ('secure-delete', 1);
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
  `,
  `
  -- The calendar reads the due dates and the completions of its days only (SPEC.md, R-037).
  CREATE INDEX tasks_by_due ON tasks (due) WHERE due IS NOT NULL;
  CREATE INDEX tasks_by_completion ON tasks (category, since);
  `,
  `
  -- Which request of the browser made it. A repeated one, after a lost answer, makes no other.
  ALTER TABLE ideas ADD COLUMN request TEXT;
  ALTER TABLE idea_files ADD COLUMN request TEXT;
  CREATE UNIQUE INDEX ideas_by_request ON ideas (request) WHERE request IS NOT NULL;
  CREATE UNIQUE INDEX idea_files_by_request ON idea_files (request) WHERE request IS NOT NULL;
  `,
  `
  -- One of the eight colors of DESIGN.md, from 1. The older projects get them in turn.
  ALTER TABLE projects ADD COLUMN color INTEGER NOT NULL DEFAULT 1;
  UPDATE projects SET color = ordered.color
    FROM (SELECT key, (row_number() OVER (ORDER BY created_at, key) - 1) % 8 + 1 AS color
          FROM projects) AS ordered
    WHERE ordered.key = projects.key;
  `,
  `
  ALTER TABLE keys ADD COLUMN used_at TEXT;
  `,
  `
  -- A move that the owner took back has 1, and its Undo has 2 (SPEC.md, R-078). Only the activity
  -- shows them. For all else, neither of them happened.
  ALTER TABLE moves ADD COLUMN undone INTEGER NOT NULL DEFAULT 0;
  `,
  `
  -- What the owner added to the answer (SPEC.md, R-022).
  ALTER TABLE questions ADD COLUMN note TEXT;
  `,
  `
  -- The changed files, and the lines (SPEC.md, R-028). Empty until the next read of GitHub.
  ALTER TABLE pulls ADD COLUMN files INTEGER;
  ALTER TABLE pulls ADD COLUMN added INTEGER;
  ALTER TABLE pulls ADD COLUMN removed INTEGER;
  `,
  `
  -- What the agent did not test (SPEC.md, R-025).
  ALTER TABLE handovers ADD COLUMN not_tested TEXT;

  -- Each suggested answer can have a result (SPEC.md, R-022). Before, it was only its text.
  UPDATE questions SET options = (
    SELECT coalesce(json_group_array(json_object('answer', value, 'result', NULL) ORDER BY key), '[]')
    FROM json_each(questions.options)
  );
  `,
  `
  -- The owner sets the order (SPEC.md, R-087): one of all projects, and one of the open tasks in
  -- each state of a project. Both begin as the order of 0.3. A returned task came first there.
  UPDATE projects SET position = ranked.place FROM (
    SELECT projects.key, row_number() OVER (
      ORDER BY workspaces.position, workspaces.number, projects.position, projects.key) AS place
    FROM projects JOIN workspaces ON workspaces.number = projects.workspace) AS ranked
  WHERE ranked.key = projects.key;
  ALTER TABLE tasks ADD COLUMN position INTEGER NOT NULL DEFAULT 0;
  UPDATE tasks SET position = ranked.place FROM (
    SELECT id, row_number() OVER (
      PARTITION BY project, CASE category WHEN 'backlog' THEN 0 WHEN 'ready' THEN 1 ELSE 2 END
      ORDER BY returned DESC,
        CASE priority WHEN 'urgent' THEN 0 WHEN 'high' THEN 1 WHEN 'normal' THEN 2 ELSE 3 END,
        due IS NULL, due, created_at, row) AS place
    FROM tasks WHERE category NOT IN ('completed', 'cancelled')) AS ranked
  WHERE ranked.id = tasks.id;
  ALTER TABLE tasks DROP COLUMN returned;
  `,
  `
  -- The mark "You" (SPEC.md, R-002). Before, the label "owner" said it. A saved view with this label
  -- keeps its tasks: the label in a filter selects the mark too.
  ALTER TABLE tasks ADD COLUMN for_owner INTEGER NOT NULL DEFAULT 0;
  UPDATE tasks SET for_owner = 1, labels = (
      SELECT coalesce(json_group_array(value ORDER BY key), '[]') FROM json_each(tasks.labels)
      WHERE lower(value) <> 'owner')
    WHERE EXISTS (SELECT 1 FROM json_each(tasks.labels) WHERE lower(value) = 'owner');
  `,
  `
  -- The one flow of 0.4: an agent finishes a task, and it waits for its merge or is Done (SPEC.md,
  -- R-025 and R-090). The reviews, the hand-overs and the questions of 0.3 become notes.
  CREATE TABLE new_notes (
    row INTEGER PRIMARY KEY AUTOINCREMENT,
    task TEXT NOT NULL REFERENCES tasks (id),
    kind TEXT NOT NULL,
    text TEXT NOT NULL,
    actor TEXT NOT NULL,
    key INTEGER REFERENCES keys (number),
    claim INTEGER,
    at TEXT NOT NULL
  ) STRICT;
  INSERT INTO new_notes (task, kind, text, actor, key, claim, at)
  SELECT task, kind, text, actor, key, claim, at FROM (
    -- The last three columns decide between texts of the same millisecond: the claim under which
    -- each one came, and there the release last, because it ended the claim.
    SELECT task, kind, text, 'agent' AS actor, key, claim, at, claim AS held,
      iif(kind = 'release', 3, 0) AS turn, row AS place
    FROM notes
    UNION ALL
    SELECT task, 'submission',
      'Submission ' || number || ' for a review.'
        || iif(revision = '', '', char(10, 10) || 'Revision: ' || revision)
        || coalesce((SELECT char(10) || group_concat(
             char(10) || '- ' || address || ' at commit ' || submission_pulls.head, '' ORDER BY place)
           FROM submission_pulls JOIN pulls ON pulls.number = pull
           WHERE submission_pulls.task = submissions.task
             AND submission = submissions.number), '')
        || iif(note = '', '', char(10, 10) || note),
      'agent', key, claim, at, claim, 1, number * 3
    FROM submissions
    UNION ALL
    SELECT task, 'review',
      'Review of submission ' || submission || ' by ' || reviewer || ': '
        || CASE outcome WHEN 'approve' THEN 'approved.' ELSE 'requested changes.' END
        || coalesce((SELECT char(10) || group_concat(char(10) || '- ' || value, '' ORDER BY key)
           FROM json_each(findings)), ''),
      'agent', key, NULL, at,
      (SELECT claim FROM submissions
       WHERE submissions.task = reviews.task AND number = reviews.submission),
      1, submission * 3 + 1
    FROM reviews
    UNION ALL
    SELECT task, 'handover',
      summary || char(10, 10) || 'How to check: ' || how_to_check
        || coalesce(char(10, 10) || 'Not tested: ' || not_tested, ''),
      'agent', key, claim, at, claim, 1, submission * 3 + 2
    FROM handovers
    UNION ALL
    SELECT task, 'question',
      'Question: ' || text
        || coalesce((SELECT char(10) || group_concat(char(10) || '- ' || (value ->> 'answer')
             || coalesce(': ' || (value ->> 'result'), ''), '' ORDER BY key)
           FROM json_each(options)), ''),
      actor, key, claim, at,
      coalesce(claim, (SELECT max(claim) FROM submissions
        WHERE submissions.task = questions.task AND submissions.at <= questions.at)),
      2, number * 2
    FROM questions
    UNION ALL
    SELECT task, 'answer',
      'Answer: ' || answer || coalesce(char(10, 10) || note, ''),
      'owner', NULL, NULL, ended_at,
      coalesce(claim, (SELECT max(claim) FROM submissions
        WHERE submissions.task = questions.task AND submissions.at <= questions.at)),
      2, number * 2 + 1
    FROM questions WHERE answer IS NOT NULL
    UNION ALL
    -- The comment of the owner who sent the task back. One that was taken back never happened.
    SELECT task, 'send_back', 'Sent back: ' || note, 'owner', NULL, NULL, at,
      handed, 4, row
    FROM (SELECT *, lag(category) OVER own AS was, lag(claim) OVER own AS handed
          FROM moves WHERE undone = 0 WINDOW own AS (PARTITION BY task ORDER BY row))
    WHERE was = 'done' AND category = 'ready' AND actor = 'owner' AND note <> ''
  ) ORDER BY at, held, turn, place;
  DROP TABLE notes;
  ALTER TABLE new_notes RENAME TO notes;
  CREATE INDEX notes_by_task ON notes (task, row);

  -- The number of the move that began the wait for the merge, while the task waits (R-028).
  ALTER TABLE tasks ADD COLUMN waits INTEGER;
  -- 1 when the task was finished with this move, and waits for its merge.
  ALTER TABLE moves ADD COLUMN waits INTEGER NOT NULL DEFAULT 0;

  CREATE TEMP TABLE moved (
    task TEXT PRIMARY KEY, category TEXT NOT NULL, waits INTEGER NOT NULL
  ) STRICT;
  INSERT INTO moved
    SELECT id, 'backlog', 0 FROM tasks
    WHERE id IN (SELECT task FROM questions WHERE ended_at IS NULL);
  INSERT INTO moved
    SELECT id, 'active', 0 FROM tasks
    WHERE category IN ('review', 'done') AND id NOT IN (SELECT task FROM moved);
  -- What was handed over, while it is still exactly what is linked.
  CREATE TEMP TABLE handed (task TEXT PRIMARY KEY, merged INTEGER NOT NULL, open INTEGER NOT NULL)
    STRICT;
  INSERT INTO handed
    SELECT last.task, min(pulls.state = 'merged'), max(pulls.state IN ('open', 'draft'))
    FROM (SELECT task, max(submission) AS submission FROM handovers GROUP BY task) AS last
    JOIN tasks ON tasks.id = last.task AND category = 'done'
    JOIN submission_pulls USING (task, submission)
    JOIN pulls ON pulls.number = pull
    WHERE (SELECT group_concat(pull, ',' ORDER BY pull) FROM task_pulls
           WHERE task_pulls.task = last.task)
      = (SELECT group_concat(pull, ',' ORDER BY pull) FROM submission_pulls AS own
         WHERE own.task = last.task AND own.submission = last.submission)
    GROUP BY last.task;
  UPDATE moved SET category = iif(merged = 1, 'completed', 'active'), waits = open
    FROM handed WHERE handed.task = moved.task;

  -- A task that goes to Later comes before the first one there that is less urgent or younger.
  -- The others there keep their order.
  CREATE TEMP TABLE placed AS
    WITH ranks AS (
      SELECT id, project, tasks.category, position, moved.category IS 'backlog' AS is_new,
        CASE priority WHEN 'urgent' THEN 0 WHEN 'high' THEN 1 WHEN 'normal' THEN 2 ELSE 3 END AS rank,
        coalesce(due, '9999-99-99') AS day, created_at, tasks.row AS age
      FROM tasks LEFT JOIN moved ON moved.task = tasks.id
    )
    SELECT id, row_number() OVER (PARTITION BY project ORDER BY
      iif(is_new, coalesce((SELECT min(other.position) FROM ranks AS other
        WHERE other.project = own.project AND other.category = 'backlog' AND NOT other.is_new
          AND (other.rank, other.day, other.created_at, other.age)
            > (own.rank, own.day, own.created_at, own.age)), 9e15), position),
      is_new DESC, rank, day, created_at, age) AS place
    FROM ranks AS own WHERE is_new OR category = 'backlog';
  UPDATE tasks SET position = place FROM placed WHERE placed.id = tasks.id;

  -- Docket moves them. The time is the one of their last move, so that no old work looks new.
  INSERT INTO moves (task, category, actor, at, waits)
    SELECT id, moved.category, 'system', since, moved.waits
    FROM moved JOIN tasks ON id = moved.task ORDER BY tasks.row;
  UPDATE tasks SET category = moved.category,
      waits = iif(moved.waits = 1, (SELECT max(row) FROM moves WHERE moves.task = tasks.id), NULL),
      status = (SELECT number FROM statuses
        WHERE statuses.project = tasks.project AND statuses.category = moved.category
        ORDER BY statuses.position LIMIT 1)
    FROM moved WHERE moved.task = tasks.id;
  DROP TABLE placed;
  DROP TABLE handed;
  DROP TABLE moved;

  DROP TABLE submission_pulls;
  DROP TABLE handovers;
  DROP TABLE reviews;
  DROP TABLE submissions;
  DROP TABLE questions;
  ALTER TABLE moves DROP COLUMN submission;
  ALTER TABLE tasks DROP COLUMN failed_reviews;
  ALTER TABLE projects DROP COLUMN agents_complete;
  DELETE FROM pulls WHERE number NOT IN (SELECT pull FROM task_pulls);
  DELETE FROM statuses WHERE category IN ('review', 'done');
  -- No task waits for the owner any more, so nothing measures it.
  DROP INDEX one_waiting;
  DELETE FROM time_entries WHERE kind = 'waiting';
  UPDATE claims SET active_category = 'active' WHERE active_category = 'review';
  UPDATE claims SET end_reason = 'moved' WHERE end_reason IN ('asked', 'failed_reviews');
  UPDATE views SET filter = json_set(filter, '$.categories', json((
      SELECT json_group_array(DISTINCT
        iif(value IN ('review', 'done', 'waiting'), 'active', value))
      FROM json_each(views.filter, '$.categories'))))
    WHERE json_type(filter, '$.categories') = 'array';
  `,
  `
  -- The four states (SPEC.md, Table 1). A cancelled task is Done with a mark.
  ALTER TABLE tasks ADD COLUMN state TEXT NOT NULL DEFAULT 'later';
  ALTER TABLE tasks ADD COLUMN cancelled INTEGER NOT NULL DEFAULT 0;
  UPDATE tasks SET cancelled = category = 'cancelled', state = CASE category
    WHEN 'backlog' THEN 'later' WHEN 'ready' THEN 'next' WHEN 'active' THEN 'doing' ELSE 'done' END;
  DROP INDEX tasks_by_category;
  DROP INDEX tasks_by_status;
  DROP INDEX tasks_by_milestone;
  DROP INDEX IF EXISTS tasks_by_completion;
  ALTER TABLE tasks DROP COLUMN status;
  ALTER TABLE tasks DROP COLUMN category;
  CREATE INDEX tasks_by_state ON tasks (state, project, position);
  CREATE INDEX tasks_by_milestone ON tasks (milestone, state);
  CREATE INDEX tasks_by_completion ON tasks (state, since);

  -- The moves of 0.3 keep the name of their category (SPEC.md, R-090). Done was not the end there.
  CREATE TABLE new_moves (
    row INTEGER PRIMARY KEY AUTOINCREMENT,
    task TEXT NOT NULL REFERENCES tasks (id),
    state TEXT NOT NULL,
    cancelled INTEGER NOT NULL,
    -- The name of 0.3. Else, there is none.
    category TEXT,
    actor TEXT NOT NULL,
    key INTEGER REFERENCES keys (number),
    claim INTEGER,
    at TEXT NOT NULL,
    note TEXT NOT NULL,
    waits INTEGER NOT NULL,
    undone INTEGER NOT NULL
  ) STRICT;
  INSERT INTO new_moves
    SELECT row, task,
      CASE category WHEN 'backlog' THEN 'later' WHEN 'ready' THEN 'next'
        WHEN 'completed' THEN 'done' WHEN 'cancelled' THEN 'done' ELSE 'doing' END,
      category = 'cancelled',
      -- The last migration made these moves, and 0.3 never did.
      iif(actor = 'system' AND (waits = 1 OR category = 'backlog'
        OR category = 'active' AND was = 'done'), NULL, category),
      actor, key, claim, at, note, waits, undone
    FROM (SELECT *, lag(category) OVER (PARTITION BY task ORDER BY row) AS was FROM moves);
  -- The number of a move is never used again, also when its task was deleted.
  DELETE FROM sqlite_sequence WHERE name = 'new_moves';
  INSERT INTO sqlite_sequence (name, seq)
    SELECT 'new_moves', seq FROM sqlite_sequence WHERE name = 'moves';
  DROP TABLE moves;
  ALTER TABLE new_moves RENAME TO moves;
  CREATE INDEX moves_by_task ON moves (task, row);

  ALTER TABLE claims DROP COLUMN active_category;
  DELETE FROM changes WHERE field = 'status';
  DROP TABLE statuses;
  DROP TABLE views;
  `,
  `
  -- Nothing measures the time any more (SPEC.md, A-028).
  DROP TABLE time_entries;
  `,
];

/** The last version of the database that 0.3 wrote. */
const LAST_OF_0_3 = 27;
const COPY_OF_0_3 = 'docket-0.3';

const BUSY_TIMEOUT = 5_000;
const CLEAR_AGAIN = 1_000;

function tryClearLog(db: Db): boolean {
  const [result] = db.pragma('wal_checkpoint(TRUNCATE)') as { busy: number }[];
  return result?.busy === 0;
}

/**
 * The write-ahead log keeps earlier text until it is empty. Another program that reads the
 * database prevents this. Then the answer is false, and Docket tries again until it works.
 */
export function clearLog(db: Db): boolean {
  if (tryClearLog(db)) {
    return true;
  }
  const timer = setInterval(() => {
    if (!db.open) {
      clearInterval(timer);
      return;
    }
    // Nobody waits for this try, so it must not stop the server.
    db.pragma('busy_timeout = 0');
    if (tryClearLog(db)) {
      clearInterval(timer);
    }
    db.pragma(`busy_timeout = ${BUSY_TIMEOUT}`);
  }, CLEAR_AGAIN);
  timer.unref();
  return false;
}

/**
 * Saves the database of 0.3 before the first change, for what the new one does not have (SPEC.md,
 * R-090). It gets its name when it is complete. Nothing replaces a complete one: when the last
 * update stopped after it, or another database of 0.3 came, the next one gets a number.
 */
function saveOld(db: Db, folder: string): void {
  const unfinished = join(folder, `${COPY_OF_0_3}.db-unfinished`);
  rmSync(unfinished, { force: true });
  // The copy has the text of the owner, and only they can read the original.
  closeSync(openSync(unfinished, 'w', 0o600));
  db.prepare('VACUUM INTO ?').run(unfinished);
  sync(unfinished);
  let copy = join(folder, `${COPY_OF_0_3}.db`);
  for (let number = 2; existsSync(copy); number += 1) {
    // An update that stops again and again does not fill the disk with equal copies.
    if (readFileSync(copy).equals(readFileSync(unfinished))) {
      rmSync(unfinished);
      return;
    }
    copy = join(folder, `${COPY_OF_0_3}-${number}.db`);
  }
  renameSync(unfinished, copy);
  sync(folder);
}

function sync(path: string): void {
  const file = openSync(path, 'r');
  fsyncSync(file);
  closeSync(file);
}

/** `folder` is where the copy of a database of 0.3 goes. */
export function openDatabase(path: string, folder = dirname(path)): Db {
  const db = new Database(path);
  db.pragma('journal_mode = WAL');
  // A confirmed change must survive a crash of the machine (SPEC.md, R-060).
  db.pragma('synchronous = FULL');
  db.pragma('foreign_keys = ON');
  // Overwrites what is deleted (SPEC.md, R-006).
  db.pragma('secure_delete = ON');
  db.pragma(`busy_timeout = ${BUSY_TIMEOUT}`);
  // The container has no folder for temporary files, and a large change needs one otherwise.
  db.pragma('temp_store = MEMORY');
  const old = db.pragma('user_version', { simple: true }) as number;
  if (old > 0 && old <= LAST_OF_0_3) {
    saveOld(db, folder);
  }
  if (old > 0 && old < MIGRATIONS.length) {
    // Removes what an earlier version deleted without overwriting it. If this fails, the database
    // keeps its version, and the next start tries it again.
    db.exec('VACUUM');
  }
  db.transaction(() => {
    const version = db.pragma('user_version', { simple: true }) as number;
    if (version > MIGRATIONS.length) {
      throw new Error('The database is from a newer version of Docket.');
    }
    for (const migration of MIGRATIONS.slice(version)) {
      db.exec(migration);
    }
    db.pragma(`user_version = ${MIGRATIONS.length}`);
  }).immediate();
  clearLog(db);
  return db;
}
