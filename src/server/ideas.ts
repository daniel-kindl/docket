// The Dump, a part of the rules (SPEC.md, R-045 to R-049). An item is material, and it never gives
// permission to start work.
import {
  ideaFileId,
  type Actor,
  type FieldChange,
  type RefusedIdea,
  type IdeaFile,
  type IdeaList,
  type IdeaPage,
  type IdeaRow,
  type IdeaState,
  type LinkedIdea,
  type LinkedTask,
  type RelatedIdea,
  type TaskLink,
  type ToolInput,
} from '../shared/schemas.ts';
import { requireWorkingKey } from './access.ts';
import { uniqueLinks } from './content.ts';
import { clearLog, type Db } from './database.ts';
import { Refusal, WrongFields } from './errors.ts';
import { fold } from './find.ts';
import type { FileStore, NewFile } from './images.ts';
import { ARCHIVED_PROJECTS, type Change } from './projects.ts';
import type { Doer } from './rules.ts';
import { cutTitle } from './title.ts';
import { syncTitles, withTitles } from './titles.ts';
import { toActor } from './view.ts';

interface Row {
  number: number;
  text: string;
  links: string;
  version: number;
  created_at: string;
  state: IdeaState;
  actor: Actor['kind'];
  key_name: string | null;
  claim: number | null;
  files: number;
  first_file: string | null;
  /** The title of the page of the first link. */
  first_title: string | null;
  /** The first image that has a preview. */
  image: number | null;
}

interface FileRow extends Omit<IdeaFile, 'by' | 'preview'> {
  preview: 0 | 1;
  actor: Actor['kind'];
  key_name: string | null;
  claim: number | null;
}

const STATE = `CASE
  WHEN ideas.archived_at IS NOT NULL THEN 'archived'
  WHEN EXISTS (SELECT 1 FROM idea_tasks WHERE idea_tasks.idea = ideas.number) THEN 'used'
  ELSE 'new' END`;

const IDEAS = `
  SELECT ideas.number, text, links, version, ideas.created_at, ${STATE} AS state, actor,
    keys.name AS key_name, claim,
    (SELECT count(*) FROM idea_files WHERE idea = ideas.number) AS files,
    (SELECT name FROM idea_files WHERE idea = ideas.number ORDER BY idea_files.number LIMIT 1)
      AS first_file,
    (SELECT number FROM idea_files WHERE idea = ideas.number AND preview = 1
      ORDER BY idea_files.number LIMIT 1) AS image,
    (SELECT title FROM idea_titles
      WHERE idea = ideas.number AND url = ideas.links ->> '$[0].url') AS first_title
  FROM ideas LEFT JOIN keys ON keys.number = ideas.key`;

/** The items that each choice of the list shows. */
const SHOWN: Record<IdeaState | 'open', string> = {
  open: 'ideas.archived_at IS NULL',
  new: `${STATE} = 'new'`,
  used: `${STATE} = 'used'`,
  archived: 'ideas.archived_at IS NOT NULL',
};

/** The most tags that an item has. */
const MOST_TAGS = 20;

interface AddedRow {
  actor: Actor['kind'];
  key_name: string | null;
  claim: number | null;
  at: string;
}

/** Who added a row of one of the tables of what is related to an item. */
const addedBy = (table: string): string =>
  `${table}.actor, keys.name AS key_name, ${table === 'idea_tasks' ? 'claim' : 'NULL'} AS claim,
    ${table}.at FROM ${table} LEFT JOIN keys ON keys.number = ${table}.key`;

const toAdded = <Row extends AddedRow>({
  actor,
  key_name,
  claim,
  ...row
}: Row): Omit<Row, 'actor' | 'key_name' | 'claim'> & { by: Actor } => ({
  ...row,
  by: toActor({ actor, key_name, claim }),
});

/** Writes one field of a task into its history. */
export type RecordChange = (
  task: string,
  change: FieldChange,
  doer: Doer,
  claim: number | null,
  at: string,
) => void;

const FILES = `
  SELECT idea_files.number AS file, idea_files.name, type, size, width, height, preview, actor,
    keys.name AS key_name, claim, at
  FROM idea_files LEFT JOIN keys ON keys.number = idea_files.key`;

interface StoredFile {
  /** The item. */
  number: number;
  file: number;
  /** False for a request that came before. */
  isNew: boolean;
}

/** The most files that an item has (SPEC.md, R-047). */
const MOST_FILES = 20;
type Annotation = Omit<ToolInput<'annotate_idea'>, 'request_id'>;
/** What is read of a line for a title. The patterns below are slow on a very long one. */
const READ_LENGTH = 1_000;

/** A line of Markdown as the reader sees it, without its signs. */
function plain(line: string): string {
  // A fence of code and a rule are only signs.
  if (/^\s*(?:```|~~~)/.test(line) || /^(?:[-*_=]\s*){3,}$/.test(line.trim())) {
    return '';
  }
  const start = line.replace(/^\s*(?:>\s*)*/, '');
  const isHeading = /^#{1,6}(?:\s|$)/.test(start);
  const text = isHeading
    ? start.replace(/^#+/, '').replace(/\s#+\s*$/, '')
    : start.replace(/^(?:[-*+]|\d{1,9}[.)])\s+(?:\[[ xX]\](?:\s+|$))?/, '');
  return (
    text
      .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
      .replace(/<(https?:\/\/[^>\s]*)>/g, '$1')
      .replace(/(`+)(.*?)\1/g, '$2')
      // Only around a word, so that a name with `_` and a sum with `*` stay.
      .replace(/(?<![\p{L}\p{N}])(\*\*|__|~~)(?=\S)(.*?\S)\1(?![\p{L}\p{N}])/gu, '$2')
      .replace(/(?<![\p{L}\p{N}*_])([*_])(?=\S)(.*?\S)\1(?![\p{L}\p{N}*_])/gu, '$2')
      .replace(/[\p{Cc}\p{Cs}]/gu, ' ')
      .trim()
  );
}

/**
 * The first line with text, else the title of the first link, else its address without its
 * scheme.
 */
function firstLine(text: string, links: TaskLink[], firstTitle: string | null): string {
  let line = '';
  for (const part of text.split('\n')) {
    line = plain(part.slice(0, READ_LENGTH));
    if (line !== '') {
      break;
    }
  }
  if (line === '') {
    line = firstTitle ?? links[0]?.url.replace(/^https?:\/\//i, '') ?? '';
  }
  return cutTitle(line);
}

const readLinks = (links: string): TaskLink[] => JSON.parse(links) as TaskLink[];

const keyOf = (doer: Doer): number | null => (doer.kind === 'agent' ? doer.key.number : null);

/** The last content of an item stays. `links` is the stored list. */
function requireContent(text: string, links: string, files: number): void {
  if (text === '' && links === '[]' && files === 0) {
    throw new WrongFields(
      [{ field: 'text', problem: 'an item needs a text, a link or a file.' }],
      'Write a text, or add a link.',
    );
  }
}

/** An item with files only has the name of its first file as its title. */
function titleOf(row: Row): string {
  const line = firstLine(row.text, readLinks(row.links), row.first_title);
  return line === '' ? cutTitle(row.first_file ?? '') : line;
}

/** How much of a text a row of the list has. */
const EXCERPT_LENGTH = 300;

/**
 * The text below the title. The line that is the title is left out only when the title has all of
 * it, and when nothing changes for the rest. A line below it can make it the head of a table. And
 * without it, a line such as `[name]: text` can become a definition, which nobody sees.
 */
function bodyOf(text: string, title: string): string {
  const start = text.replace(/^\s*\n/, '');
  const end = `${start}\n`.indexOf('\n');
  const line = start.slice(0, end).trimEnd();
  const isTitle = /^\S/.test(line) && line.replace(/^#{1,6}\s+/, '') === title;
  const rest = start.slice(end + 1);
  const isAlone = !/^\s*[-=|:][-=|:\s]*(?:\n|$)/.test(rest) && !rest.includes(']:');
  return isTitle && isAlone && !line.startsWith('[') ? rest.replace(/^(?:\s*\n)+/, '') : text;
}

/** What a row shows below the title: the start of the text, else the address of the first link. */
function excerptOf(row: Row, title: string): string {
  const body = bodyOf(row.text, title)
    .slice(0, EXCERPT_LENGTH)
    .replace(/[\uD800-\uDBFF]$/, '');
  const address = readLinks(row.links)[0]?.url.replace(/^https?:\/\//i, '') ?? '';
  return body === '' && address !== title ? address : body;
}

const toFile = ({ actor, key_name, claim, preview, ...file }: FileRow): IdeaFile => ({
  ...file,
  preview: preview === 1,
  by: toActor({ actor, key_name, claim }),
});

export class Ideas {
  constructor(
    private readonly db: Db,
    private readonly change: Change,
    private readonly now: () => string,
    private readonly files: FileStore,
    private readonly record: RecordChange,
  ) {}

  private find(number: number): Row {
    const row = this.db.prepare<[number], Row>(`${IDEAS} WHERE ideas.number = ?`).get(number);
    if (row === undefined) {
      throw new Refusal('not_found', `There is no item ${number}.`, 'Open the Dump.');
    }
    return row;
  }

  private toListed(row: Row): IdeaRow {
    const line = titleOf(row);
    const tasks = this.listTasks(row.number).map(({ id, title }) => ({ id, title }));
    const projects = this.listProjects(row.number);
    return {
      number: row.number,
      line,
      excerpt: excerptOf(row, line),
      image: row.image,
      links: readLinks(row.links).length,
      state: row.state,
      created_by: toActor(row),
      created_at: row.created_at,
      minutes: Math.floor((Date.parse(this.now()) - Date.parse(row.created_at)) / 60_000),
      files: row.files,
      tasks,
      more_tasks: Math.max(0, tasks.length - 1),
      projects: projects.map(({ name }) => name),
      suggested_project: this.suggestProject(row.number),
    };
  }

  /** The newest first. */
  list(state: IdeaState | undefined, limit: number): IdeaList {
    const where = SHOWN[state ?? 'open'];
    const ideas = this.db
      .prepare<[number], Row>(`${IDEAS} WHERE ${where} ORDER BY ideas.number DESC LIMIT ?`)
      .all(limit)
      .map((row) => this.toListed(row));
    const total = this.db
      .prepare<[], number>(`SELECT count(*) FROM ideas WHERE ${where}`)
      .pluck()
      .get();
    return { ideas, total: total ?? 0 };
  }

  /** The rows of these items, the newest first, as the list has them. */
  rows(numbers: number[]): IdeaRow[] {
    return this.db
      .prepare<[string], Row>(
        `${IDEAS} WHERE ideas.number IN (SELECT value FROM json_each(?))
         ORDER BY ideas.number DESC`,
      )
      .all(JSON.stringify(numbers))
      .map((row) => this.toListed(row));
  }

  /** The tags of an item, in the order in which they were added. */
  tagsOf(number: number): string[] {
    return this.listTags(number).map(({ tag }) => tag);
  }

  /** The earlier versions, the newest first, and who wrote what the item has now. */
  private history(row: Row): Pick<IdeaPage, 'changed_by' | 'changed_at' | 'versions'> {
    const replaced = this.db
      .prepare<
        [number],
        {
          version: number;
          text: string;
          links: string;
          actor: Actor['kind'];
          key_name: string | null;
          claim: number | null;
          at: string;
        }
      >(
        `SELECT version, text, links, actor, keys.name AS key_name, claim, at
         FROM idea_versions LEFT JOIN keys ON keys.number = idea_versions.key
         WHERE idea = ? ORDER BY version`,
      )
      .all(row.number);
    // The change that replaced a version wrote the next one.
    let written = { by: toActor(row), at: row.created_at };
    const versions = replaced.map(({ version, text, links, at, ...changer }) => {
      const earlier = { version, text, links: readLinks(links), ...written };
      written = { by: toActor(changer), at };
      return earlier;
    });
    return { changed_by: written.by, changed_at: written.at, versions: versions.reverse() };
  }

  /** Who wrote the text of now, and who the links. */
  private findWriters(row: Row): RefusedIdea['changed_by'] {
    const { changed_by, versions } = this.history(row);
    const ofNow = { text: row.text, links: readLinks(row.links), by: changed_by };
    const find = (field: 'text' | 'links'): Actor => {
      let { by } = ofNow;
      for (const version of versions) {
        if (JSON.stringify(version[field]) !== JSON.stringify(ofNow[field])) {
          break;
        }
        ({ by } = version);
      }
      return by;
    };
    return { text: find('text'), links: find('links') };
  }

  private listTasks(number: number): IdeaPage['tasks'] {
    return this.db
      .prepare<
        [number],
        Omit<LinkedTask, 'status'> & AddedRow & { status: number; status_name: string }
      >(
        `SELECT tasks.id, tasks.title, tasks.category, tasks.status, statuses.name AS status_name,
           ${addedBy('idea_tasks')}
         JOIN tasks ON tasks.id = idea_tasks.task
         JOIN statuses ON statuses.number = tasks.status
         WHERE idea = ? ORDER BY tasks.row`,
      )
      .all(number)
      .map(({ status, status_name, ...task }) => ({
        ...toAdded(task),
        status: { status, name: status_name },
      }));
  }

  private listTags(number: number): IdeaPage['tags'] {
    return this.db
      .prepare<[number], AddedRow & { tag: string }>(
        `SELECT tag, ${addedBy('idea_tags')} WHERE idea = ? ORDER BY idea_tags.rowid`,
      )
      .all(number)
      .map(toAdded);
  }

  private listNotes(number: number): IdeaPage['notes'] {
    return this.db
      .prepare<[number], AddedRow & { number: number; text: string }>(
        `SELECT idea_notes.number, text, ${addedBy('idea_notes')}
         WHERE idea = ? ORDER BY idea_notes.number`,
      )
      .all(number)
      .map(toAdded);
  }

  private listProjects(number: number): IdeaPage['projects'] {
    return this.db
      .prepare<[number], AddedRow & { key: string; name: string }>(
        `SELECT projects.key, projects.name, ${addedBy('idea_projects')}
         JOIN projects ON projects.key = idea_projects.project
         WHERE idea = ? ORDER BY projects.key`,
      )
      .all(number)
      .map(({ key, name, ...added }) => ({ key, name, ...toAdded(added) }));
  }

  /** The project of a task from the item. An archived one takes no task. */
  private suggestProject(number: number): string | null {
    const key = this.db
      .prepare<[number], string>(
        `SELECT project FROM idea_projects
         WHERE idea = ? AND project NOT IN (${ARCHIVED_PROJECTS}) ORDER BY project`,
      )
      .pluck()
      .get(number);
    return key ?? null;
  }

  private listIdeas(number: number): RelatedIdea[] {
    return this.db
      .prepare<{ number: number }, AddedRow & { other: number }>(
        `SELECT iif(first = @number, second, first) AS other, ${addedBy('idea_ideas')}
         WHERE first = @number OR second = @number ORDER BY other`,
      )
      .all({ number })
      .map((row) => this.toRelated(row));
  }

  /** The items that are related to a project. */
  ofProject(key: string): RelatedIdea[] {
    return this.db
      .prepare<[string], AddedRow & { other: number }>(
        `SELECT idea AS other, ${addedBy('idea_projects')} WHERE project = ? ORDER BY idea`,
      )
      .all(key)
      .map((row) => this.toRelated(row));
  }

  private toRelated({ other, ...added }: AddedRow & { other: number }): RelatedIdea {
    const row = this.find(other);
    return { number: other, title: titleOf(row), state: row.state, ...toAdded(added) };
  }

  /** Where the list of its state has an item. */
  private placeOf({ number, state }: Row): IdeaPage['place'] {
    const place = this.db
      .prepare<[number], IdeaPage['place']>(
        `SELECT count(*) FILTER (WHERE number >= ?) AS at, count(*) AS of
         FROM ideas WHERE ${SHOWN[state]}`,
      )
      .get(number);
    return place ?? { at: 1, of: 1 };
  }

  page(number: number): IdeaPage {
    const row = this.find(number);
    const title = titleOf(row);
    const links = withTitles(this.db, number, readLinks(row.links));
    return {
      number,
      state: row.state,
      version: row.version,
      text: row.text,
      links,
      created_by: toActor(row),
      created_at: row.created_at,
      ...this.history(row),
      files: this.listFiles(number),
      tags: this.listTags(number),
      notes: this.listNotes(number),
      tasks: this.listTasks(number),
      projects: this.listProjects(number),
      ideas: this.listIdeas(number),
      actions: ['make_task', 'edit', row.state === 'archived' ? 'restore' : 'archive', 'delete'],
      suggested_title: title,
      suggested_project: this.suggestProject(number),
      body: bodyOf(row.text, title),
      place: this.placeOf(row),
    };
  }

  /** The items that are linked with a task, in the order of their numbers. */
  ofTask(task: string): LinkedIdea[] {
    return this.db
      .prepare<[string], Row>(
        `${IDEAS} WHERE ideas.number IN (SELECT idea FROM idea_tasks WHERE task = ?)
         ORDER BY ideas.number`,
      )
      .all(task)
      .map(({ number, state, text, links }) => ({
        number,
        state,
        text,
        links: withTitles(this.db, number, readLinks(links)),
      }));
  }

  create(text: string, links: TaskLink[], doer: Doer): number {
    return this.change((at) => {
      const stored = JSON.stringify(uniqueLinks(links));
      requireContent(text, stored, 0);
      return this.insert(text, stored, doer, at);
    });
  }

  /** The file that a request of the browser stored, and its item. */
  fileOf(request: string | undefined): { number: number; file: number } | undefined {
    return this.db
      .prepare<[string | null], { number: number; file: number }>(
        'SELECT idea AS number, number AS file FROM idea_files WHERE request = ?',
      )
      .get(request ?? null);
  }

  /** The item that a request of the browser made. */
  madeBy(request: string | undefined): number | undefined {
    return this.db
      .prepare<[string | null], number>('SELECT number FROM ideas WHERE request = ?')
      .pluck()
      .get(request ?? null);
  }

  /**
   * Adds an item for a request of the browser. A repeated request, after a lost answer, returns the
   * item of the first one.
   */
  createOnce(
    text: string,
    links: TaskLink[],
    request: string | undefined,
  ): { number: number; isNew: boolean } {
    return this.change(() => {
      const made = this.madeBy(request);
      if (made !== undefined) {
        return { number: made, isNew: false };
      }
      const number = this.create(text, links, { kind: 'owner' });
      this.db.prepare('UPDATE ideas SET request = ? WHERE number = ?').run(request ?? null, number);
      return { number, isNew: true };
    });
  }

  /**
   * Adds an item, or edits, archives or restores the one that `idea` names, all or nothing. The
   * inputs are checked already.
   */
  save(
    { idea, version, text, links, archived }: Omit<ToolInput<'save_idea'>, 'request_id'>,
    doer: Doer,
  ): { number: number; version: number; state: IdeaState } {
    return this.change(() => {
      const number = idea ?? this.create(text ?? '', links ?? [], doer);
      if (idea !== undefined && (text !== undefined || links !== undefined)) {
        // Without a version, the edit is refused.
        this.edit(idea, { version: version ?? 0, text, links }, doer);
      }
      if (archived !== undefined) {
        this.setArchived(number, archived);
      }
      const saved = this.find(number);
      return { number, version: saved.version, state: saved.state };
    });
  }

  private listFiles(idea: number): IdeaFile[] {
    return this.db
      .prepare<[number], FileRow>(`${FILES} WHERE idea = ? ORDER BY idea_files.number`)
      .all(idea)
      .map(toFile);
  }

  getFile(file: number): IdeaFile {
    const row = this.db
      .prepare<[number], FileRow>(`${FILES} WHERE idea_files.number = ?`)
      .get(file);
    if (row === undefined) {
      throw new Refusal('not_found', `There is no file ${file}.`, 'Open the item again.');
    }
    return toFile(row);
  }

  /** A file and its item, for an agent. */
  findFile(number: number): { idea: number; file: IdeaFile } {
    const idea = this.db
      .prepare<[number], number>('SELECT idea FROM idea_files WHERE number = ?')
      .pluck()
      .get(number);
    if (idea === undefined) {
      throw new Refusal(
        'not_found',
        `There is no file ${ideaFileId(number)}.`,
        'Call get_idea to see the files of an item.',
      );
    }
    return { idea, file: this.getFile(number) };
  }

  /** Refuses an address for a file of an item that is not there, or that is full. */
  requireRoom(number: number): void {
    if (this.find(number).files >= MOST_FILES) {
      throw new Refusal(
        'invalid_input',
        `idea: item ${number} has ${MOST_FILES} files, which is the most.`,
        'Make another item. Only the owner deletes a file.',
      );
    }
  }

  /** The numbers of all files, to find files on the disk that belong to none. */
  listFileNumbers(): number[] {
    return this.db.prepare<[], number>('SELECT number FROM idea_files').pluck().all();
  }

  /**
   * Stores a received file with its item. Without a number, the item is new, and it exists only
   * when its file does. Files are no part of the version of an item. The item or the key of an
   * agent can be gone by now, or the item full.
   */
  addFile(
    number: number | undefined,
    name: string,
    upload: NewFile,
    doer: Doer,
    request?: string,
  ): StoredFile {
    const store = (at: string, keep: (file: number) => void): StoredFile => {
      const made = this.fileOf(request);
      if (made !== undefined) {
        return { ...made, isNew: false };
      }
      if (doer.kind === 'agent') {
        requireWorkingKey(this.db, doer.key);
      }
      if (number !== undefined && this.find(number).files >= MOST_FILES) {
        throw new Refusal(
          'conflict',
          `Item ${number} has ${MOST_FILES} files, which is the most.`,
          'Delete a file, or make another item.',
        );
      }
      const idea = number ?? this.insert('', '[]', doer, at);
      const { lastInsertRowid } = this.db
        .prepare(
          `INSERT INTO idea_files (idea, name, type, size, width, height, preview, actor, key, at,
             request)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          idea,
          name,
          upload.type,
          upload.size,
          upload.width,
          upload.height,
          upload.preview === undefined ? 0 : 1,
          doer.kind,
          keyOf(doer),
          at,
          request ?? null,
        );
      const file = Number(lastInsertRowid);
      keep(file);
      return { number: idea, file, isNew: true };
    };
    return this.files.store(
      upload,
      (keep) => this.change((at) => store(at, keep)),
      () => this.listFileNumbers(),
    );
  }

  /** The last content of an item stays. The answer is as the one of `remove`. */
  removeFile(file: number): { number: number; isGone: boolean } {
    let number = 0;
    let isGone = false;
    this.change(
      (at) => {
        this.db.prepare('DELETE FROM addresses WHERE idea_file = ?').run(file);
        const idea = this.db
          .prepare<[number], number>('DELETE FROM idea_files WHERE number = ? RETURNING idea')
          .pluck()
          .get(file);
        if (idea === undefined) {
          throw new Refusal('not_found', `There is no file ${file}.`, 'Open the item again.');
        }
        const { text, links, files } = this.find(idea);
        if (text === '' && links === '[]' && files === 0) {
          throw new Refusal(
            'conflict',
            `This is the only content of item ${idea}. An item needs a text, a link or a file.`,
            'Write a text first, or delete the item.',
          );
        }
        number = idea;
        this.recordDeletion('idea_file', at);
        this.scrubSearch();
      },
      () => {
        this.files.removeDeleted([file]);
        isGone = clearLog(this.db);
      },
    );
    return { number, isGone };
  }

  /** The tag without its capital letters, as it was added. The answer is as the one of `remove`. */
  removeTag(number: number, tag: string): boolean {
    return this.removeAddition('idea_tag', () => {
      this.find(number);
      const { changes } = this.db
        .prepare('DELETE FROM idea_tags WHERE idea = ? AND folded = ?')
        .run(number, fold(tag));
      if (changes === 0) {
        throw new Refusal('not_found', `Item ${number} has no such tag.`, 'Open the item again.');
      }
    });
  }

  /** The number of its item comes back with the answer of `remove`. */
  removeNote(note: number): { number: number; isGone: boolean } {
    let number = 0;
    const isGone = this.removeAddition('idea_note', () => {
      const idea = this.db
        .prepare<[number], number>('DELETE FROM idea_notes WHERE number = ? RETURNING idea')
        .pluck()
        .get(note);
      if (idea === undefined) {
        throw new Refusal('not_found', `There is no note ${note}.`, 'Open the item again.');
      }
      number = idea;
    });
    return { number, isGone };
  }

  /** What an agent added is no part of the version of an item, and no content that it needs. */
  private removeAddition(kind: 'idea_tag' | 'idea_note', work: () => void): boolean {
    let isGone = false;
    this.change(
      (at) => {
        work();
        this.recordDeletion(kind, at);
        this.scrubSearch();
      },
      () => {
        isGone = clearLog(this.db);
      },
    );
    return isGone;
  }

  /**
   * The index of the search keeps parts of deleted words where its pages divide, also with
   * secure-delete. Only a new index from the stored entries has none (SPEC.md, R-006).
   */
  private scrubSearch(): void {
    this.db.prepare(`INSERT INTO idea_search (idea_search) VALUES ('rebuild')`).run();
  }

  private recordDeletion(kind: 'idea' | 'idea_file' | 'idea_tag' | 'idea_note', at: string): void {
    this.db.prepare(`INSERT INTO deletions (kind, actor, at) VALUES (?, 'owner', ?)`).run(kind, at);
  }

  private insert(text: string, links: string, doer: Doer, at: string): number {
    const { lastInsertRowid } = this.db
      .prepare(
        `INSERT INTO ideas (text, links, version, actor, key, created_at)
         VALUES (?, ?, 1, ?, ?, ?)`,
      )
      .run(text, links, doer.kind, keyOf(doer), at);
    const number = Number(lastInsertRowid);
    syncTitles(this.db, number, links);
    return number;
  }

  /** Keeps what was before. The same value changes nothing. Returns the version. */
  edit(
    number: number,
    edit: { version: number; text?: string | undefined; links?: TaskLink[] | undefined },
    doer: Doer,
  ): number {
    return this.change((at) => {
      const row = this.find(number);
      if (edit.version !== row.version) {
        const current: RefusedIdea = {
          version: row.version,
          text: row.text,
          links: readLinks(row.links),
          changed_by: this.findWriters(row),
        };
        throw new Refusal(
          'version_conflict',
          edit.version > row.version
            ? `Item ${number} has version ${row.version}, not ${edit.version}.`
            : `Item ${number} changed since you read it. It has version ${row.version} now.`,
          'Add your change to the current text, and send it with the current version.',
          undefined,
          undefined,
          current,
        );
      }
      const text = edit.text ?? row.text;
      const links = edit.links === undefined ? row.links : JSON.stringify(uniqueLinks(edit.links));
      if (text === row.text && links === row.links) {
        return row.version;
      }
      requireContent(text, links, row.files);
      this.db
        .prepare(
          `INSERT INTO idea_versions (idea, version, text, links, actor, key, at)
           VALUES (?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(number, row.version, row.text, row.links, doer.kind, keyOf(doer), at);
      this.db
        .prepare('UPDATE ideas SET text = ?, links = ?, version = ? WHERE number = ?')
        .run(text, links, row.version + 1, number);
      syncTitles(this.db, number, links);
      return row.version + 1;
    });
  }

  /**
   * The owner brings the text and the links of an earlier version back, as a new one. `version` is
   * the one that was read. Returns the version of now.
   */
  restoreVersion(number: number, earlier: number, version: number): number {
    return this.change(() => {
      this.find(number);
      const old = this.db
        .prepare<[number, number], { text: string; links: string }>(
          'SELECT text, links FROM idea_versions WHERE idea = ? AND version = ?',
        )
        .get(number, earlier);
      if (old === undefined) {
        throw new Refusal(
          'not_found',
          `Item ${number} has no earlier version ${earlier}.`,
          'Open the item again.',
        );
      }
      const content = { version, text: old.text, links: readLinks(old.links) };
      return this.edit(number, content, { kind: 'owner' });
    });
  }

  /** An item that is archived already keeps its time. */
  setArchived(number: number, isArchived: boolean): void {
    this.change((at) => {
      this.find(number);
      if (isArchived) {
        this.db
          .prepare('UPDATE ideas SET archived_at = ? WHERE number = ? AND archived_at IS NULL')
          .run(at, number);
      } else {
        this.db
          .prepare(
            'UPDATE ideas SET archived_at = NULL WHERE number = ? AND archived_at IS NOT NULL',
          )
          .run(number);
      }
    });
  }

  /** Refuses the call when the owner has no such item. */
  require(number: number): void {
    this.find(number);
  }

  /** The same for an agent that names items, with the task of its call for the log. */
  requireAll(numbers: number[], task?: string, claim?: number): void {
    const has = this.db.prepare<[number], number>('SELECT 1 FROM ideas WHERE number = ?').pluck();
    for (const number of numbers) {
      if (has.get(number) === undefined) {
        throw new Refusal(
          'not_found',
          `There is no item ${number}.`,
          'Check the number of the item. ideas of a task names its items.',
          task,
          claim,
        );
      }
    }
  }

  /** A relation that is there keeps its actor and time. */
  relateTask(number: number, task: string, doer: Doer, claim: number | null, at: string): void {
    this.db
      .prepare(
        `INSERT INTO idea_tasks (idea, task, actor, key, claim, at) VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT DO NOTHING`,
      )
      .run(number, task, doer.kind, keyOf(doer), claim, at);
  }

  private numbersOfTask(task: string): number[] {
    return this.db
      .prepare<[string], number>('SELECT idea FROM idea_tasks WHERE task = ? ORDER BY idea')
      .pluck()
      .all(task);
  }

  /** The history of a task has its items by number only. */
  private changeTask(
    task: string,
    doer: Doer,
    claim: number | null,
    at: string,
    work: () => void,
  ): void {
    const old = this.numbersOfTask(task).join(', ');
    work();
    const now = this.numbersOfTask(task).join(', ');
    if (now !== old) {
      this.record(task, { field: 'ideas', old, new: now }, doer, claim, at);
    }
  }

  private unrelateTask(number: number, task: string): void {
    this.db.prepare('DELETE FROM idea_tasks WHERE idea = ? AND task = ?').run(number, task);
  }

  /** These become all the items of a task. They exist already. */
  setOfTask(task: string, numbers: number[], doer: Doer, claim: number | null, at: string): void {
    this.changeTask(task, doer, claim, at, () => {
      for (const number of this.numbersOfTask(task).filter((old) => !numbers.includes(old))) {
        this.unrelateTask(number, task);
      }
      for (const number of numbers) {
        this.relateTask(number, task, doer, claim, at);
      }
    });
  }

  /**
   * Adds to an item and removes nothing. What is there already stays as it is. All that the call
   * names exists, and the caller holds the transaction.
   */
  annotate(
    { idea, tags = [], note, tasks = [], projects = [], ideas = [] }: Annotation,
    doer: Doer,
    at: string,
  ): { number: number; version: number; state: IdeaState } {
    const by = [doer.kind, keyOf(doer), at] as const;
    const addTag = this.db.prepare(
      `INSERT INTO idea_tags (idea, tag, folded, actor, key, at) VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT DO NOTHING`,
    );
    for (const tag of tags) {
      addTag.run(idea, tag, fold(tag), ...by);
    }
    if (this.listTags(idea).length > MOST_TAGS) {
      throw new Refusal(
        'invalid_input',
        `tags: an item has at most ${MOST_TAGS} tags.`,
        'Add fewer tags. get_idea shows the tags of the item.',
      );
    }
    if (note !== undefined) {
      this.db
        .prepare(
          `INSERT INTO idea_notes (idea, text, actor, key, at)
           SELECT @idea, @note, @actor, @key, @at
           WHERE NOT EXISTS (SELECT 1 FROM idea_notes WHERE idea = @idea AND text = @note)`,
        )
        .run({ idea, note, actor: doer.kind, key: keyOf(doer), at });
    }
    const addProject = this.db.prepare(
      `INSERT INTO idea_projects (idea, project, actor, key, at) VALUES (?, ?, ?, ?, ?)
       ON CONFLICT DO NOTHING`,
    );
    for (const project of projects) {
      addProject.run(idea, project, ...by);
    }
    const addIdea = this.db.prepare(
      `INSERT INTO idea_ideas (first, second, actor, key, at) VALUES (?, ?, ?, ?, ?)
       ON CONFLICT DO NOTHING`,
    );
    for (const other of ideas) {
      addIdea.run(Math.min(idea, other), Math.max(idea, other), ...by);
    }
    for (const task of new Set(tasks)) {
      this.changeTask(task, doer, null, at, () => {
        this.relateTask(idea, task, doer, null, at);
      });
    }
    const { version, state } = this.find(idea);
    return { number: idea, version, state };
  }

  /**
   * Leaves only the entry that the owner deleted an item (SPEC.md, R-006). The answer is false
   * when another program still keeps the old text in the log of the database.
   */
  remove(number: number): boolean {
    let isGone = false;
    let files: number[] = [];
    this.change(
      (at) => {
        this.find(number);
        files = this.listFiles(number).map(({ file }) => file);
        this.db
          .prepare(
            `DELETE FROM addresses
             WHERE idea = ? OR idea_file IN (SELECT number FROM idea_files WHERE idea = ?)`,
          )
          .run(number, number);
        const tasks = this.db
          .prepare<[number], string>('SELECT task FROM idea_tasks WHERE idea = ?')
          .pluck()
          .all(number);
        for (const task of tasks) {
          this.changeTask(task, { kind: 'owner' }, null, at, () => {
            this.unrelateTask(number, task);
          });
        }
        this.db.prepare('DELETE FROM idea_tags WHERE idea = ?').run(number);
        this.db.prepare('DELETE FROM idea_notes WHERE idea = ?').run(number);
        this.db.prepare('DELETE FROM idea_projects WHERE idea = ?').run(number);
        this.db
          .prepare('DELETE FROM idea_ideas WHERE first = @number OR second = @number')
          .run({ number });
        this.db.prepare('DELETE FROM idea_versions WHERE idea = ?').run(number);
        this.db.prepare('DELETE FROM idea_files WHERE idea = ?').run(number);
        this.db.prepare('DELETE FROM idea_titles WHERE idea = ?').run(number);
        this.db.prepare('DELETE FROM ideas WHERE number = ?').run(number);
        this.recordDeletion('idea', at);
        this.scrubSearch();
      },
      () => {
        this.files.removeDeleted(files);
        isGone = clearLog(this.db);
      },
    );
    return isGone;
  }
}
