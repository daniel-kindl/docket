// The Dump, a part of the rules (SPEC.md, R-045 to R-049). An item is material, and it never gives
// permission to start work.
import type {
  Actor,
  CurrentIdea,
  IdeaList,
  IdeaPage,
  IdeaState,
  LinkedIdea,
  LinkedTask,
  TaskLink,
} from '../shared/schemas.ts';
import { uniqueLinks } from './content.ts';
import { clearLog, type Db } from './database.ts';
import { Refusal } from './errors.ts';
import type { Change } from './projects.ts';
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
}

const STATE = `CASE
  WHEN ideas.archived_at IS NOT NULL THEN 'archived'
  WHEN EXISTS (SELECT 1 FROM idea_tasks WHERE idea_tasks.idea = ideas.number) THEN 'used'
  ELSE 'new' END`;

const IDEAS = `
  SELECT ideas.number, text, links, version, ideas.created_at, ${STATE} AS state, actor,
    keys.name AS key_name, claim
  FROM ideas LEFT JOIN keys ON keys.number = ideas.key`;

/** The items that each choice of the list shows. */
const SHOWN: Record<IdeaState | 'open', string> = {
  open: 'ideas.archived_at IS NULL',
  new: `${STATE} = 'new'`,
  used: `${STATE} = 'used'`,
  archived: 'ideas.archived_at IS NOT NULL',
};

const TITLE_LENGTH = 200;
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

/** The first line with text, else the address of the first link without its scheme. */
function firstLine(text: string, links: TaskLink[]): string {
  let line = '';
  for (const part of text.split('\n')) {
    line = plain(part.slice(0, READ_LENGTH));
    if (line !== '') {
      break;
    }
  }
  if (line === '') {
    line = links[0]?.url.replace(/^https?:\/\//i, '') ?? '';
  }
  // No character is cut in two.
  return line
    .slice(0, TITLE_LENGTH)
    .replace(/[\uD800-\uDBFF]$/, '')
    .trim();
}

const readLinks = (links: string): TaskLink[] => JSON.parse(links) as TaskLink[];

export class Ideas {
  constructor(
    private readonly db: Db,
    private readonly change: Change,
    private readonly now: () => string,
  ) {}

  private find(number: number): Row {
    const row = this.db.prepare<[number], Row>(`${IDEAS} WHERE ideas.number = ?`).get(number);
    if (row === undefined) {
      throw new Refusal('not_found', `There is no item ${number}.`, 'Open the Dump.');
    }
    return row;
  }

  /** The newest first. */
  list(state: IdeaState | undefined, limit: number): IdeaList {
    const where = SHOWN[state ?? 'open'];
    const now = Date.parse(this.now());
    const ideas = this.db
      .prepare<[number], Row>(`${IDEAS} WHERE ${where} ORDER BY ideas.number DESC LIMIT ?`)
      .all(limit)
      .map((row) => ({
        number: row.number,
        line: firstLine(row.text, readLinks(row.links)),
        state: row.state,
        created_by: toActor(row),
        created_at: row.created_at,
        minutes: Math.floor((now - Date.parse(row.created_at)) / 60_000),
      }));
    const total = this.db
      .prepare<[], number>(`SELECT count(*) FROM ideas WHERE ${where}`)
      .pluck()
      .get();
    return { ideas, total: total ?? 0 };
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

  private listTasks(number: number): LinkedTask[] {
    return this.db
      .prepare<[number], Omit<LinkedTask, 'status'> & { status: number; status_name: string }>(
        `SELECT tasks.id, tasks.title, tasks.category, tasks.status, statuses.name AS status_name
         FROM idea_tasks
         JOIN tasks ON tasks.id = idea_tasks.task
         JOIN statuses ON statuses.number = tasks.status
         WHERE idea = ? ORDER BY tasks.row`,
      )
      .all(number)
      .map(({ status, status_name, ...task }) => ({
        ...task,
        status: { status, name: status_name },
      }));
  }

  page(number: number): IdeaPage {
    const row = this.find(number);
    const links = readLinks(row.links);
    return {
      number,
      state: row.state,
      version: row.version,
      text: row.text,
      links,
      created_by: toActor(row),
      created_at: row.created_at,
      ...this.history(row),
      tasks: this.listTasks(number),
      actions: ['make_task', 'edit', row.state === 'archived' ? 'restore' : 'archive', 'delete'],
      suggested_title: firstLine(row.text, links),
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
      .map(({ number, state, text, links }) => ({ number, state, text, links: readLinks(links) }));
  }

  create(text: string, links: TaskLink[]): number {
    return this.change((at) => {
      const { lastInsertRowid } = this.db
        .prepare(
          `INSERT INTO ideas (text, links, version, actor, created_at)
           VALUES (?, ?, 1, 'owner', ?)`,
        )
        .run(text, JSON.stringify(uniqueLinks(links)), at);
      return Number(lastInsertRowid);
    });
  }

  /** Keeps what was before. The same value changes nothing. Returns the version. */
  edit(
    number: number,
    edit: { version: number; text?: string | undefined; links?: TaskLink[] | undefined },
  ): number {
    return this.change((at) => {
      const row = this.find(number);
      if (edit.version !== row.version) {
        const current: CurrentIdea = {
          version: row.version,
          text: row.text,
          links: readLinks(row.links),
        };
        throw new Refusal(
          'version_conflict',
          `Item ${number} changed since you read it. It has version ${row.version} now.`,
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
      if (text === '' && links === '[]') {
        throw new Refusal(
          'invalid_input',
          'text: an item needs a text or a link.',
          'Write a text, or add a link.',
        );
      }
      this.db
        .prepare(
          `INSERT INTO idea_versions (idea, version, text, links, actor, at)
           VALUES (?, ?, ?, ?, 'owner', ?)`,
        )
        .run(number, row.version, row.text, row.links, at);
      this.db
        .prepare('UPDATE ideas SET text = ?, links = ?, version = ? WHERE number = ?')
        .run(text, links, row.version + 1, number);
      return row.version + 1;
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

  /** Links an item with a task that the owner made from it. */
  relate(number: number, task: string): void {
    this.change((at) => {
      this.find(number);
      this.db
        .prepare(`INSERT INTO idea_tasks (idea, task, actor, at) VALUES (?, ?, 'owner', ?)`)
        .run(number, task, at);
    });
  }

  /**
   * Leaves only the entry that the owner deleted an item (SPEC.md, R-006). The answer is false
   * when another program still keeps the old text in the log of the database.
   */
  remove(number: number): boolean {
    let isGone = false;
    this.change(
      (at) => {
        this.find(number);
        this.db.prepare('DELETE FROM idea_tasks WHERE idea = ?').run(number);
        this.db.prepare('DELETE FROM idea_versions WHERE idea = ?').run(number);
        this.db.prepare('DELETE FROM ideas WHERE number = ?').run(number);
        this.db
          .prepare(`INSERT INTO deletions (kind, actor, at) VALUES ('idea', 'owner', ?)`)
          .run(at);
      },
      () => {
        isGone = clearLog(this.db);
      },
    );
    return isGone;
  }
}
