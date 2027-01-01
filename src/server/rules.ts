// Each change of a task goes through these rules, from MCP and from the web API (SPEC.md, C-004).
import {
  type Roadmap,
  type ViewScope,
  type Calendar,
  type CalendarDay,
  type CalendarEntry,
  type CalendarSpan,
  type ProjectList,
  CATEGORIES,
  type BulkChanges,
  type TaskChoices,
  type ViewSort,
  changesText,
  type Actor,
  type Board,
  type Category,
  type ChecklistItem,
  type About,
  type Comment,
  type CurrentText,
  type FieldChange,
  type Filter,
  type FindKind,
  type Home,
  type ProjectTasks,
  type Startable,
  type IdeaFile,
  type IdeaState,
  type Image,
  type LinkedTask,
  type Period,
  type Plan,
  type Priority,
  type ProjectPage,
  type PullChecks,
  type PullRequest,
  type PullState,
  type TaskState,
  type Reasoned,
  type Task,
  type TaskChanges,
  type TaskLink,
  type TaskRow,
  type TimeChange,
  type TimePage,
  type Undo,
  type TimeReport,
  type ToolInput,
  type ToolName,
  type ViewGroup,
  type ViewPage,
} from '../shared/schemas.ts';
import { hashSecret, newSecret, requireWorkingKey, type AgentKey } from './access.ts';
import { readColumns, readGroupedList, readGroups, type BoardCards, type Place } from './board.ts';
import { gridOf, readCompleted, readDue, recordedDays, totalOf, type Placed } from './calendar.ts';
import type { Clock } from './clock.ts';
import {
  checklistChange,
  isRewritten,
  editChecklist,
  findCycle,
  linksText,
  tickItems,
  uniqueLinks,
} from './content.ts';
import { clearLog, type Db } from './database.ts';
import type { Days } from './days.ts';
import { Refusal, WrongFields, type ErrorCode } from './errors.ts';
import {
  daysLate,
  filterCondition,
  findComments,
  findIdeas,
  findMilestones,
  findTasks,
  fold,
  isStale,
  join,
  LATE,
  orderOf,
  todayOf,
  type Condition,
  type Found,
  type FoundIdeas,
  type Moment,
  type Selection,
} from './find.ts';
import { readAbout } from './about.ts';
import type { Reads } from './github.ts';
import type { FileStore, NewImage } from './images.ts';
import { nextOf, rangeOf, type MilestoneEdit } from './milestones.ts';
import {
  LAST_PLACE,
  listBeside,
  OPEN_BLOCKERS,
  placeTask,
  CATEGORY_OF,
  STATE_OF,
  WORK_ORDER,
  type Spot,
} from './order.ts';
import { readPlan, readProjectTasks } from './plan.ts';
import { ARCHIVED_PROJECTS, Projects } from './projects.ts';
import { defaultStatus } from './statuses.ts';
import type { TimeLog } from './time.ts';
import {
  categoryName,
  isFinished,
  minutesBetween,
  pullName,
  pullWarnings,
  toActivity,
  toActor,
  type Move,
  type StoredChange,
  type StoredNote,
} from './view.ts';
import { Ideas } from './ideas.ts';
import { Undos } from './undo.ts';
import { Views } from './views.ts';

/** Who does something: the owner, Docket itself, or an agent with its key. */
export type Doer = { kind: 'owner' | 'system' } | { kind: 'agent'; key: AgentKey };

interface ActorColumns {
  actor: Actor['kind'];
  key_name: string | null;
  claim: number | null;
}

type TaskColumns = Omit<ActorColumns, 'claim'> & {
  id: string;
  project: string;
  project_name: string;
  title: string;
  description: string;
  category: Category;
  status: number;
  status_name: string;
  priority: Priority;
  due: string | null;
  since: string;
  created_at: string;
  holder: string | null;
  holder_claim: number | null;
  active_at: string | null;
  /** The number of the wait for its merge (SPEC.md, R-025). */
  waits: number | null;
  version: number;
  checklist: string;
  last_item: number;
  labels: string;
  milestone: number | null;
  milestone_name: string | null;
  links: string;
  /** Whether an unfinished task must be finished first. */
  blocked: 0 | 1;
  for_owner: 0 | 1;
};

interface Claim {
  task: string;
  number: number;
  category: Category;
}

const TASKS = `
  SELECT tasks.id, tasks.project, projects.name AS project_name,
    title, tasks.description, category,
    status, (SELECT name FROM statuses WHERE number = tasks.status) AS status_name, priority,
    due, since, tasks.created_at, tasks.actor, creator.name AS key_name, holders.name AS holder,
    claims.number AS holder_claim, claims.active_at, waits,
    version, checklist, last_item, labels, links, milestone, for_owner,
    (SELECT name FROM milestones WHERE number = tasks.milestone) AS milestone_name, EXISTS (SELECT 1 ${OPEN_BLOCKERS}) AS blocked
  FROM tasks
  JOIN projects ON projects.key = tasks.project
  LEFT JOIN keys AS creator ON creator.number = tasks.key
  LEFT JOIN claims ON claims.task = tasks.id AND claims.ended_at IS NULL
  LEFT JOIN keys AS holders ON holders.number = claims.key`;

/** What `next_task` can give to an agent. */
const STARTABLE = `tasks.category = 'ready' AND for_owner = 0 AND tasks.project NOT IN (${ARCHIVED_PROJECTS})
  AND NOT EXISTS (SELECT 1 ${OPEN_BLOCKERS})`;

const STALE_LIST = 10;
const REPEAT_WITHIN = 24 * 60 * 60 * 1000;
/** The tasks of a longer cycle would not fit into an answer. */
const CYCLE_LIST = 20;
/** How long the home page shows what agents cancelled or reopened. */
const ADDRESS_AGE = 10 * 60 * 1000;

/**
 * What a one-time address is for. An upload has the name and the size that the agent announced,
 * and one without an item makes a new one.
 */
export type OnceTarget =
  | { kind: 'task_upload'; task: string; claim: number | null; name: string; size: number }
  | { kind: 'image'; task: string; image: number }
  | { kind: 'item_upload'; idea: number | undefined; name: string; size: number }
  | { kind: 'item_file'; idea: number; file: number };

export type OnceAddress = OnceTarget & { key: AgentKey };

/** The columns of the table. A download of a file has no item of its own there. */
interface AddressColumns {
  task: string | null;
  claim: number | null;
  image: number | null;
  idea: number | null;
  idea_file: number | null;
  name: string | null;
  size: number | null;
}

/** The CHECK of the table keeps each other combination out. */
function toTarget(row: AddressColumns): OnceTarget {
  const { task, claim, image, idea, idea_file: file, name, size } = row;
  if (file !== null) {
    return { kind: 'item_file', idea: idea ?? 0, file };
  }
  if (task !== null && image !== null) {
    return { kind: 'image', task, image };
  }
  const announced = { name: name ?? '', size: size ?? 0 };
  return task === null
    ? { kind: 'item_upload', idea: idea ?? undefined, ...announced }
    : { kind: 'task_upload', task, claim, ...announced };
}

function toColumns(target: OnceTarget): AddressColumns {
  const none = {
    task: null,
    claim: null,
    image: null,
    idea: null,
    idea_file: null,
    name: null,
    size: null,
  };
  switch (target.kind) {
    case 'task_upload': {
      const { task, claim, name, size } = target;
      return { ...none, task, claim, name, size };
    }
    case 'image':
      return { ...none, task: target.task, image: target.image };
    case 'item_upload': {
      const { idea, name, size } = target;
      return { ...none, idea: idea ?? null, name, size };
    }
    case 'item_file':
      return { ...none, idea_file: target.file };
  }
}

/** A call of an agent with a `request_id`. */
export interface AgentRequest {
  tool: ToolName;
  requestId: string;
  input: string;
}

/** A claim that a task has now. */
export interface NewClaim {
  task: Task;
  claimId: string;
  claim: number;
}

function agentActor(name: string, claim: number | null = null): Actor {
  return { kind: 'agent', name, ...(claim === null ? {} : { claim }) };
}

function holderText({ id, holder }: TaskColumns, stale: boolean): string {
  const silent = stale ? ', but was silent for two hours or more' : '';
  return `${holder ?? 'An agent'} works on ${id}${silent}.`;
}

function toRow(row: TaskColumns, moment: Moment): TaskRow {
  const { now } = moment;
  return {
    id: row.id,
    title: row.title,
    category: row.category,
    status: { status: row.status, name: row.status_name },
    priority: row.priority,
    due: row.due,
    milestone:
      row.milestone === null ? null : { milestone: row.milestone, name: row.milestone_name ?? '' },
    created_by: toActor({ ...row, claim: null }),
    holder: row.holder === null ? null : agentActor(row.holder, row.holder_claim),
    waits_for_merge: row.waits !== null,
    blocked: row.blocked === 1 && !['completed', 'cancelled'].includes(row.category),
    stale: isStale(row.active_at, now),
    silent: row.active_at === null ? null : minutesBetween(row.active_at, now),
    for_owner: row.for_owner === 1,
    late: daysLate(row, todayOf(moment)),
    since: row.since,
    minutes: minutesBetween(row.since, now),
  };
}

/** A task that waits for its merge. The number is the one of this wait, and never used again. */
export interface Wait {
  task: string;
  wait: number;
}

/** What `finish_task` is about, before Docket asks GitHub. */
export interface Finish {
  addresses: string[];
  /** The state, the claim and the linked pull requests of that moment. */
  before: string;
}

interface StoredPull {
  number: number;
  address: string;
  title: string;
  state: PullState;
  head: string;
  checks: PullChecks;
  files: number | null;
  added: number | null;
  removed: number | null;
}

function cannotUndo(why: string, task?: string): Refusal {
  return new Refusal('conflict', `This cannot be taken back. ${why}`, 'Load the page again.', task);
}

type EndReason = 'released' | 'taken_over' | 'moved' | 'finished';

function toReasoned({ by, at, note }: Move): Reasoned {
  return { by, at, reason: note };
}

function lastCancellation(category: Category, moves: Move[]): Reasoned | null {
  const last = moves.at(-1);
  return category === 'cancelled' && last !== undefined ? toReasoned(last) : null;
}

function lastCompletion(category: Category, moves: Move[]): Task['completion'] {
  const last = moves.at(-1);
  return category === 'completed' && last !== undefined ? { by: last.by, at: last.at } : null;
}

/** Only an agent gives a reason. */
function lastReopening(moves: Move[]): Reasoned | null {
  const last = moves.findLast((move, index) => {
    const from = moves[index - 1]?.to;
    return from !== undefined && isFinished(from) && !isFinished(move.to);
  });
  return last?.by.kind === 'agent' ? toReasoned(last) : null;
}

/** What the address of a board says: the filter, the columns and the sort. */
type BoardAddress = Filter & {
  group?: ViewGroup | undefined;
  sort?: ViewSort | undefined;
  more?: number;
};

interface ViewAddress {
  /** The tasks of a list. */
  limit: number;
  /** The finished cards of each column of a board besides the first ones. */
  more: number;
  sort?: ViewSort | undefined;
}

/** What the address of a calendar says. */
interface CalendarAddress {
  span?: CalendarSpan | undefined;
  date?: string | undefined;
}

/** A drag in the calendar. */
type CalendarMove = { date: string } & (
  { kind: 'due'; task: string } | { kind: 'target'; milestone: number }
);

export class Rules {
  /** The last read that was saved for each pull request. */
  private readonly newest = new Map<string, number>();
  private readonly undos = new Undos();
  readonly projects: Projects;
  readonly views: Views;
  readonly ideas: Ideas;

  constructor(
    private readonly db: Db,
    private readonly now: Clock,
    private readonly files: FileStore,
    ideaFiles: FileStore,
    private readonly time: TimeLog,
    private readonly days: Days,

    /** Runs after each change that is stored. */
    private readonly onChange: () => void,
  ) {
    this.projects = new Projects(db, (work, finish) => this.change(work, finish));
    this.views = new Views(
      db,
      (work, finish) => this.change(work, finish),
      () => ({ now: this.now().toISOString(), days }),
    );
    this.ideas = new Ideas(
      db,
      (work, finish) => this.change(work, finish),
      () => this.now().toISOString(),
      ideaFiles,
      (id, change, doer, claim, at) => {
        this.recordChange(id, change, doer, claim, at);
      },
    );
  }

  /**
   * Runs a change completely or not at all. A change can be a part of another one. `finish` does
   * what must follow a stored change, before anything else can fail.
   */
  private change<Result>(work: (at: string) => Result, finish?: (result: Result) => void): Result {
    if (this.db.inTransaction) {
      return work(this.now().toISOString());
    }
    const before = this.countChanges();
    const result = this.db.transaction(() => work(this.now().toISOString())).immediate();
    finish?.(result);
    if (this.countChanges() !== before) {
      this.onChange();
    }
    return result;
  }

  private countChanges(): number | undefined {
    return this.db.prepare<[], number>('SELECT total_changes()').pluck().get();
  }

  /**
   * Runs a call with a `request_id`. A repeated one returns the first result and does nothing.
   * A refused call is not remembered (SPEC.md, R-016).
   */
  once(call: AgentRequest, key: AgentKey, work: () => object): { result: object } {
    return this.change((at) => {
      this.db
        .prepare('DELETE FROM requests WHERE at <= ?')
        .run(new Date(Date.parse(at) - REPEAT_WITHIN).toISOString());
      const known = this.findRequest(call, key);
      if (known === undefined) {
        const result = work();
        this.db
          .prepare(
            `INSERT INTO requests (key, tool, request_hash, input_hash, result, at)
             VALUES (?, ?, ?, ?, ?, ?)`,
          )
          .run(
            key.number,
            call.tool,
            hashSecret(call.requestId),
            hashSecret(call.input),
            JSON.stringify(result),
            at,
          );
        return { result };
      }
      if (known.input_hash !== hashSecret(call.input)) {
        throw new Refusal(
          'request_id_reused',
          'This request_id came with other input before.',
          'Use a new request_id for a new call.',
        );
      }
      return { result: JSON.parse(known.result) as object };
    });
  }

  /** Whether `once` has an answer already, so that nothing must be read for the call. */
  isRepeated(call: AgentRequest, key: AgentKey): boolean {
    return this.findRequest(call, key) !== undefined;
  }

  private findRequest(
    { tool, requestId }: AgentRequest,
    key: AgentKey,
  ): { input_hash: string; result: string } | undefined {
    return this.db
      .prepare<[number, string, string, string], { input_hash: string; result: string }>(
        `SELECT input_hash, result FROM requests
         WHERE key = ? AND tool = ? AND request_hash = ? AND at > ?`,
      )
      .get(
        key.number,
        tool,
        hashSecret(requestId),
        new Date(this.now().getTime() - REPEAT_WITHIN).toISOString(),
      );
  }

  getProject(key: string): ProjectPage {
    const page = this.projects.page(key);
    const tasks = this.db
      .prepare<[string], TaskColumns>(`${TASKS} WHERE tasks.project = ? ORDER BY tasks.row DESC`)
      .all(key);
    const now = this.now().toISOString();
    return {
      ...page,
      tasks: tasks.map((task) => toRow(task, this.momentOf(now))),
      ideas: this.ideas.ofProject(key),
    };
  }

  // Tasks

  /** A task of the owner may be started at once. A task of an agent waits in Backlog. */
  createTasks(
    input: ToolInput<'create_tasks'>,
    doer: Doer,
    category: Category = doer.kind === 'owner' ? 'ready' : 'backlog',
  ): { id: string; ref?: string; category: Category }[] {
    return this.change((at) => {
      const created = input.tasks.map((task) => {
        this.projects.find(task.project);
        const number = this.db
          .prepare<[string], number>(
            'UPDATE projects SET last_number = last_number + 1 WHERE key = ? RETURNING last_number',
          )
          .pluck()
          .get(task.project);
        const id = `${task.project}-${number ?? 0}`;
        const checklist = editChecklist(id, { items: [], lastItem: 0 }, task.checklist ?? []);
        if (task.milestone !== undefined) {
          this.projects.milestones.checkFor(task.project, task.milestone, 'milestone');
        }
        this.db
          .prepare(
            `INSERT INTO tasks
               (id, project, title, description, category, priority, due, since, created_at,
                actor, key, checklist, last_item, labels, links, milestone, for_owner, status, position)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ${defaultStatus('?')},
               ${LAST_PLACE})`,
          )
          .run(
            id,
            task.project,
            task.title,
            task.description ?? '',
            category,
            task.priority ?? 'normal',
            task.due ?? null,
            at,
            at,
            doer.kind,
            doer.kind === 'agent' ? doer.key.number : null,
            JSON.stringify(checklist.items),
            checklist.lastItem,
            JSON.stringify(this.spellLabels(task.project, task.labels ?? [])),
            JSON.stringify(uniqueLinks(task.links ?? [])),
            task.milestone ?? null,
            task.for_owner === true ? 1 : 0,
            task.project,
            category,
            task.project,
            STATE_OF[category],
          );
        this.recordMove(id, category, doer, null, at);
        // A new task has its items from the start, as each other field.
        if (task.idea !== undefined) {
          this.ideas.requireAll([task.idea]);
          this.ideas.relateTask(task.idea, id, doer, null, at);
        }
        return { id, ...(task.ref === undefined ? {} : { ref: task.ref }), category };
      });
      const refs = new Map(created.map(({ id, ref }) => [`ref:${ref ?? ''}`, id]));
      const names = new Map(
        created.flatMap(({ id, ref }) => (ref === undefined ? [] : [[id, `ref:${ref}`]])),
      );
      input.tasks.forEach(({ blocked_by }, index) => {
        const blockers = (blocked_by ?? []).map((blocker) => refs.get(blocker) ?? blocker);
        this.setBlockers(created[index]?.id ?? '', blockers, names);
      });
      return created;
    });
  }

  private requireInUse(project: string): void {
    if (this.projects.page(project).archived) {
      throw new Refusal(
        'conflict',
        `Project ${project} is archived.`,
        'Restore the project first.',
      );
    }
  }

  /**
   * Adds an item of the owner, with the project that they named (SPEC.md, R-045). `add` stores it.
   * All or nothing. A request that came before changes nothing, also not with another project.
   */
  addIdea<Added extends { number: number }>(
    project: string | undefined,
    isRepeated: boolean,
    add: () => Added,
  ): Added {
    return this.change(() => {
      if (project === undefined || isRepeated) {
        return add();
      }
      // First, because a file that is stored already would stay on the disk.
      this.requireInUse(project);
      const added = add();
      this.relateIdea(added.number, project);
      return added;
    });
  }

  /** The owner says that an item belongs to a project. */
  relateIdea(idea: number, project: string): void {
    this.requireInUse(project);
    this.annotateIdea({ idea, projects: [project] }, { kind: 'owner' });
  }

  /**
   * A task that the owner makes from an item of the Dump, linked with it. The text stays in the
   * item (SPEC.md, R-049).
   */
  createTaskFromIdea(
    number: number,
    { title, project, column }: { title: string; project: string; column?: Category | undefined },
  ): { id: string; category: Category } {
    return this.change(() => {
      this.requireInUse(project);
      this.ideas.require(number);
      const [task] = this.createTasks(
        { tasks: [{ project, title, idea: number }] },
        { kind: 'owner' },
        column,
      );
      if (task === undefined) {
        throw new Error('No task was created.');
      }
      return task;
    });
  }

  /**
   * Adds tags, a note and relations to an item of the Dump, all or nothing (SPEC.md, R-050). The
   * text, the links, the files and the version of the item stay.
   */
  annotateIdea(
    input: Omit<ToolInput<'annotate_idea'>, 'request_id'>,
    doer: Doer,
  ): { number: number; version: number; state: IdeaState } {
    return this.change((at) => {
      this.ideas.requireAll([input.idea]);
      for (const task of input.tasks ?? []) {
        this.findRow(task);
      }
      for (const project of input.projects ?? []) {
        this.projects.find(project);
      }
      this.ideas.requireAll(input.ideas ?? []);
      return this.ideas.annotate(input, doer, at);
    });
  }

  /** A label has one spelling in a project: the first one. */
  private spellLabels(project: string, labels: string[]): string[] {
    const known = this.db
      .prepare<[string], string>(
        `SELECT value FROM tasks, json_each(tasks.labels)
         WHERE project = ? GROUP BY value ORDER BY min(tasks.row) DESC`,
      )
      .pluck()
      .all(project);
    // The last entry of a name wins, so the oldest spelling comes last.
    const spelling = new Map(
      [...labels.toReversed(), ...known].map((label) => [fold(label), label]),
    );
    return [...new Set(labels.map((label) => spelling.get(fold(label)) ?? label))];
  }

  /** The tasks on the other side of the blockers of this task. */
  private listLinkedTasks(id: string, side: 'blocker' | 'task'): LinkedTask[] {
    const own = side === 'blocker' ? 'task' : 'blocker';
    return this.db
      .prepare<[string], Omit<LinkedTask, 'status'> & { status: number; status_name: string }>(
        `SELECT id, title, category, status,
           (SELECT name FROM statuses WHERE number = tasks.status) AS status_name
         FROM blockers JOIN tasks ON id = ${side} WHERE ${own} = ? ORDER BY tasks.row`,
      )
      .all(id)
      .map(({ status, status_name, ...task }) => ({
        ...task,
        status: { status, name: status_name },
      }));
  }

  private listBlockers(id: string): LinkedTask[] {
    return this.listLinkedTasks(id, 'blocker');
  }

  private openBlockers(id: string): string[] {
    return this.listBlockers(id)
      .filter(({ category }) => category !== 'completed' && category !== 'cancelled')
      .map((blocker) => blocker.id);
  }

  /** Replaces the whole list. `names` has the names that the caller knows for new tasks. */
  private setBlockers(id: string, blockers: string[], names = new Map<string, string>()): void {
    this.db.prepare('DELETE FROM blockers WHERE task = ?').run(id);
    const wrong = (code: ErrorCode, message: string, next: string, task?: string): WrongFields =>
      new WrongFields([{ field: 'blocked_by', problem: message }], next, {
        code,
        message,
        ...(task === undefined ? {} : { task }),
      });
    for (const blocker of new Set(blockers)) {
      try {
        this.findRow(blocker);
      } catch (error) {
        throw error instanceof Refusal
          ? wrong(error.code, error.message, error.next, error.task)
          : error;
      }
      this.db.prepare('INSERT INTO blockers (task, blocker) VALUES (?, ?)').run(id, blocker);
    }
    const blockersOf = this.db
      .prepare<[string], string>('SELECT blocker FROM blockers WHERE task = ?')
      .pluck();
    const cycle = findCycle(id, (task) => blockersOf.all(task));
    if (cycle !== undefined) {
      const path = cycle.map((task) => names.get(task) ?? task);
      const left = path.length - CYCLE_LIST;
      if (left > 0) {
        path.splice(CYCLE_LIST / 2, left, `${left} more`);
      }
      throw wrong(
        'cycle',
        `These tasks would wait for each other: ${path.join(' waits for ')}.`,
        'Remove one of these blockers.',
        names.has(id) ? undefined : id,
      );
    }
  }

  private recordChange(
    id: string,
    change: FieldChange,
    doer: Doer,
    claim: number | null,
    at: string,
  ): void {
    this.db
      .prepare(
        `INSERT INTO changes (task, field, old, new, actor, key, claim, at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        change.field,
        change.old,
        change.new,
        doer.kind,
        doer.kind === 'agent' ? doer.key.number : null,
        claim,
        at,
      );
  }

  /** The text needs the version that the caller read. The other fields do not. */
  updateTask(
    {
      task: id,
      changes,
      version,
      claim_id,
    }: Pick<ToolInput<'update_task'>, 'task' | 'changes' | 'version' | 'claim_id'>,
    doer: Doer,
    reads?: Reads,
  ): { version: number; category: Category; claim: number | undefined } {
    return this.change((at) => {
      const row = this.findRow(id);
      const claim = this.readClaim(id, claim_id, doer);
      if (changesText(changes) && version !== row.version) {
        throw new Refusal(
          'version_conflict',
          version !== undefined && version > row.version
            ? `${id} has version ${row.version}, not ${version}.`
            : `${id} changed since you read it. It has version ${row.version} now.`,
          'Add your change to the current text, and send it with the current version.',
          id,
          claim,
          {
            version: row.version,
            title: row.title,
            description: row.description,
            checklist: JSON.parse(row.checklist) as ChecklistItem[],
            changed_by: {
              title: this.findWriter(row, 'title'),
              description: this.findWriter(row, 'description'),
              checklist: this.findWriter(row, 'checklist'),
            },
          } satisfies CurrentText,
        );
      }
      const current = this.saveChanges(row, changes, doer, claim ?? null, at);
      if (changes.pull_requests !== undefined) {
        this.linkPulls(id, changes.pull_requests ?? [], reads, doer, claim ?? null, at);
      }

      if (claim !== undefined) {
        this.touch(id, at);
      }
      return { version: current, category: row.category, claim };
    });
  }

  /** Saves the fields that are not the same as before, each with its history. */
  private saveChanges(
    row: TaskColumns,
    changes: TaskChanges,
    doer: Doer,
    claim: number | null,
    at: string,
  ): number {
    const { id } = row;
    const save = (
      field: Exclude<
        FieldChange['field'],
        | 'category'
        | 'status'
        | 'blocked_by'
        | 'ideas'
        | 'pull_requests'
        | 'milestone'
        | 'position'
        | 'for_owner'
      >,
      value: string | null,
      show = (old: string, now: string): { old: string; new: string } => ({ old, new: now }),
    ): void => {
      if (value === row[field]) {
        return;
      }
      this.db.prepare(`UPDATE tasks SET ${field} = ? WHERE id = ?`).run(value, id);
      if (field === 'title' || field === 'description' || field === 'checklist') {
        this.db.prepare('UPDATE tasks SET version = ? WHERE id = ?').run(row.version + 1, id);
      }
      const change = { field, ...show(row[field] ?? '', value ?? '') };
      this.recordChange(id, change, doer, claim, at);
    };
    const { title, description, checklist, priority, due, labels, links, blocked_by } = changes;
    if (changes.ideas !== undefined) {
      const ideas = changes.ideas ?? [];
      this.ideas.requireAll(ideas, id, claim ?? undefined);
      this.ideas.setOfTask(id, ideas, doer, claim, at);
    }
    if (changes.status !== undefined) {
      this.setStatus(row, changes.status, doer, claim, at);
    }
    if (changes.milestone !== undefined) {
      this.setMilestone(row, changes.milestone, doer, claim, at);
    }
    if (title !== undefined) {
      save('title', title);
    }
    if (description !== undefined) {
      save('description', description ?? '');
    }
    if (checklist !== undefined) {
      const before = {
        items: JSON.parse(row.checklist) as ChecklistItem[],
        lastItem: row.last_item,
      };
      const { items, lastItem } = editChecklist(id, before, checklist ?? []);
      save('checklist', JSON.stringify(items), (old, now) =>
        checklistChange(JSON.parse(old) as ChecklistItem[], JSON.parse(now) as ChecklistItem[]),
      );
      this.db.prepare('UPDATE tasks SET last_item = ? WHERE id = ?').run(lastItem, id);
    }
    if (priority !== undefined) {
      save('priority', priority ?? 'normal');
    }
    if (due !== undefined) {
      save('due', due);
    }
    if (changes.for_owner !== undefined) {
      const isFor = changes.for_owner ?? false;
      if (isFor !== (row.for_owner === 1)) {
        this.db.prepare('UPDATE tasks SET for_owner = ? WHERE id = ?').run(isFor ? 1 : 0, id);
        const [old, now] = isFor ? ['', 'You'] : ['You', ''];
        this.recordChange(id, { field: 'for_owner', old, new: now }, doer, claim, at);
      }
    }
    if (labels !== undefined) {
      save('labels', JSON.stringify(this.spellLabels(row.project, labels ?? [])), (old, now) => ({
        old: (JSON.parse(old) as string[]).join(', '),
        new: (JSON.parse(now) as string[]).join(', '),
      }));
    }
    if (links !== undefined) {
      save('links', JSON.stringify(uniqueLinks(links ?? [])), (old, now) => ({
        old: linksText(JSON.parse(old) as TaskLink[]),
        new: linksText(JSON.parse(now) as TaskLink[]),
      }));
    }
    if (blocked_by !== undefined) {
      const list = (): string =>
        this.listBlockers(id)
          .map((blocker) => blocker.id)
          .join(', ');
      const old = list();
      this.setBlockers(id, blocked_by ?? []);
      const change = { field: 'blocked_by' as const, old, new: list() };
      if (change.old !== change.new) {
        this.recordChange(id, change, doer, claim, at);
      }
    }
    if (changes.position !== undefined) {
      this.changePlace(id, { position: changes.position }, doer, claim, at);
    }
    return this.findRow(id).version;
  }

  /** The history keeps the number only, so that a name can change and be deleted. */
  private setMilestone(
    row: TaskColumns,
    number: number | null,
    doer: Doer,
    claim: number | null,
    at: string,
  ): void {
    if (number !== null) {
      const field = 'changes.milestone';
      this.projects.milestones.checkFor(row.project, number, field, row.id, claim ?? undefined);
    }
    if (number === row.milestone) {
      return;
    }
    this.db.prepare('UPDATE tasks SET milestone = ? WHERE id = ?').run(number, row.id);
    const change = {
      field: 'milestone' as const,
      old: String(row.milestone ?? ''),
      new: String(number ?? ''),
    };
    this.recordChange(row.id, change, doer, claim, at);
  }

  /** Only the owner deletes a milestone. Its tasks stay, and have none after it (R-006). */
  deleteMilestone(project: string, number: number): boolean {
    let isGone = false;
    const remove = (at: string): void => {
      this.projects.milestones.require(project, number);
      const tasks = this.db
        .prepare<[number], string>('SELECT id FROM tasks WHERE milestone = ? ORDER BY row')
        .pluck()
        .all(number);
      for (const id of tasks) {
        this.saveChanges(this.findRow(id), { milestone: null }, { kind: 'owner' }, null, at);
      }
      this.projects.milestones.delete(number);
      this.db
        .prepare(
          `INSERT INTO deletions (kind, project, actor, at) VALUES ('milestone', ?, 'owner', ?)`,
        )
        .run(project, at);
    };
    this.change(remove, () => {
      isGone = clearLog(this.db);
    });
    return isGone;
  }

  /** Changes the status inside the category, which is no move (SPEC.md, R-003). */
  private setStatus(
    row: TaskColumns,
    number: number,
    doer: Doer,
    claim: number | null,
    at: string,
  ): void {
    const { name } = this.projects.statuses.checkFor(row, number);
    if (number === row.status) {
      return;
    }
    this.db.prepare('UPDATE tasks SET status = ? WHERE id = ?').run(number, row.id);
    const change = { field: 'status' as const, old: row.status_name, new: name };
    this.recordChange(row.id, change, doer, claim, at);
  }

  /** Only the owner removes a status. Each task that it had gets the change in its history. */
  removeStatus(project: string, number: number, target: number | undefined): void {
    this.change((at) => {
      const { from, to, tasks } = this.projects.statuses.remove(project, number, target);
      for (const id of tasks) {
        const change = { field: 'status' as const, old: from, new: to };
        this.recordChange(id, change, { kind: 'owner' }, null, at);
      }
    });
  }

  /**
   * Leaves only the entry that the owner deleted a task (SPEC.md, R-006). The answer is false
   * when another program still keeps the old text in the log of the database.
   */
  deleteTask(id: string): boolean {
    let isGone = false;
    const remove = (at: string): number[] => {
      const { project } = this.findRow(id);
      const numbers = this.listImages(id).map((image) => image.file);
      const waiting = this.db
        .prepare<[string], string>('SELECT task FROM blockers WHERE blocker = ?')
        .pluck()
        .all(id);
      for (const task of waiting) {
        const blocked_by = this.listBlockers(task).map((blocker) => blocker.id);
        const others = blocked_by.filter((blocker) => blocker !== id);
        this.saveChanges(this.findRow(task), { blocked_by: others }, { kind: 'owner' }, null, at);
      }
      for (const table of [
        'time_entries',
        'addresses',
        'images',
        'comments',
        'deletions',
        'blockers',
        'task_pulls',
        'changes',
        'notes',
        'moves',
        'claims',
        'idea_tasks',
      ]) {
        this.db.prepare(`DELETE FROM ${table} WHERE task = ?`).run(id);
      }
      this.db.prepare('DELETE FROM tasks WHERE id = ?').run(id);
      this.forgetPulls();
      this.forgetRef(id);
      this.scrubSearch();
      this.db
        .prepare(`INSERT INTO deletions (kind, project, actor, at) VALUES ('task', ?, 'owner', ?)`)
        .run(project, at);
      return numbers;
    };
    this.change(remove, (images) => {
      this.files.removeDeleted(images);
      isGone = clearLog(this.db);
    });
    return isGone;
  }

  /** A remembered answer of `create_tasks` keeps the ID, but not the name that the agent gave. */
  private forgetRef(id: string): void {
    const remembered = this.db
      .prepare<[string], { row: number; result: string }>(
        `SELECT rowid AS row, result FROM requests WHERE tool = 'create_tasks' AND instr(result, ?) > 0`,
      )
      .all(`"${id}"`);
    for (const { row, result } of remembered) {
      const answer = JSON.parse(result) as { tasks: { id: string; ref?: string }[] };
      const tasks = answer.tasks.map(({ ref, ...task }) =>
        ref === undefined || task.id === id ? task : { ref, ...task },
      );
      this.db
        .prepare('UPDATE requests SET result = ? WHERE rowid = ?')
        .run(JSON.stringify({ ...answer, tasks }), row);
    }
  }

  private findRow(id: string): TaskColumns {
    const row = this.db.prepare<[string], TaskColumns>(`${TASKS} WHERE tasks.id = ?`).get(id);
    if (row === undefined) {
      throw new Refusal(
        'not_found',
        `There is no task ${id}.`,
        'Check the ID. find lists the tasks.',
        id,
      );
    }
    return row;
  }

  getTask(id: string): Task {
    const row = this.findRow(id);
    const allMoves = this.db
      .prepare<
        [string],
        ActorColumns & {
          row: number;
          category: Category;
          at: string;
          note: string;
          waits: 0 | 1;
          undone: 0 | 1 | 2;
        }
      >(
        `SELECT row, category, actor, at, claim, note, waits, undone, keys.name AS key_name
         FROM moves LEFT JOIN keys ON keys.number = moves.key WHERE task = ? ORDER BY row`,
      )
      .all(id)
      .map((move): Move => ({
        row: move.row,
        to: move.category,
        by: toActor(move),
        at: move.at,
        note: move.note,
        waits: move.waits === 1,
        undone: move.undone,
      }));
    const moves = allMoves.filter(({ undone }) => undone === 0);
    const notes = this.db
      .prepare<[string], ActorColumns & Omit<StoredNote, 'by'>>(
        `SELECT kind, text, actor, claim, at, keys.name AS key_name
         FROM notes LEFT JOIN keys ON keys.number = notes.key WHERE task = ? ORDER BY row`,
      )
      .all(id)
      .map((note) => ({ kind: note.kind, text: note.text, at: note.at, by: toActor(note) }));
    const now = this.now().toISOString();
    const milestones = this.projects.milestones.choices(row.project);
    /** By number and the name of now. A deleted one has its number only. */
    const nameMilestone = (number: string): string => {
      const found = milestones.find((other) => String(other.milestone) === number);
      const name = found === undefined ? '' : ` ${found.name}`;
      return number === '' ? '' : `#${number}${name}`;
    };
    const changes = this.db
      .prepare<[string], ActorColumns & Omit<StoredChange, 'by'>>(
        `SELECT field, old, new, actor, claim, at, keys.name AS key_name
         FROM changes LEFT JOIN keys ON keys.number = changes.key WHERE task = ? ORDER BY row`,
      )
      .all(id)
      .map((change) => ({
        field: change.field,
        old: change.field === 'milestone' ? nameMilestone(change.old) : change.old,
        new: change.field === 'milestone' ? nameMilestone(change.new) : change.new,
        by: toActor(change),
        at: change.at,
      }));
    const checklist = JSON.parse(row.checklist) as ChecklistItem[];
    const comments = this.listComments(id);
    const images = this.listImages(id);
    const deletions = this.db
      .prepare<[string], { kind: 'comment' | 'image'; at: string }>(
        'SELECT kind, at FROM deletions WHERE task = ? ORDER BY row',
      )
      .all(id)
      .map((deletion) => ({ ...deletion, by: { kind: 'owner' as const } }));
    const history = { notes, changes, comments, images, deletions };
    return {
      ...toRow(row, this.momentOf(now)),
      project: { key: row.project, name: row.project_name },
      version: row.version,
      description: row.description,
      milestone: milestones.find((other) => other.milestone === row.milestone) ?? null,
      milestone_choices: milestones.map(({ milestone, name, state }) => ({
        milestone,
        name,
        state,
      })),
      checklist,
      checked: { done: checklist.filter((item) => item.done).length, total: checklist.length },
      labels: JSON.parse(row.labels) as string[],
      links: JSON.parse(row.links) as TaskLink[],
      ideas: this.ideas.ofTask(id),
      pull_requests: this.listPullRequests(row),
      blocked_by: this.listBlockers(id),
      blocks: this.listLinkedTasks(id, 'task'),
      created_at: row.created_at,
      notes: notes.map(({ by, at, text }) => ({ by, at, text })).reverse(),
      cancellation: lastCancellation(row.category, moves),
      completion: lastCompletion(row.category, moves),
      reopening: lastReopening(moves),
      images,
      comments,
      startable:
        ['backlog', 'ready'].includes(row.category) &&
        row.blocked + row.for_owner === 0 &&
        !this.projects.isArchived(row.project),
      ...this.time.ofTask(id, now),
      activity: toActivity(history, allMoves),
    };
  }

  /** Who wrote a text last, or else who created the task. A tick writes no text. */
  private findWriter(row: TaskColumns, field: 'title' | 'description' | 'checklist'): Actor {
    const last = this.db
      .prepare<[string, string], ActorColumns & { old: string; new: string }>(
        `SELECT old, new, actor, claim, name AS key_name
         FROM changes LEFT JOIN keys ON keys.number = changes.key
         WHERE task = ? AND field = ? ORDER BY row DESC`,
      )
      .all(row.id, field)
      .find((change) => field !== 'checklist' || isRewritten(change));
    return toActor(last ?? { ...row, claim: null });
  }

  private listComments(id: string): Comment[] {
    return this.db
      .prepare<[string], ActorColumns & Omit<Comment, 'by'>>(
        `SELECT comments.number, text, actor, claim, at, name AS key_name
         FROM comments LEFT JOIN keys ON keys.number = comments.key
         WHERE task = ? ORDER BY comments.number`,
      )
      .all(id)
      .map((row) => ({ number: row.number, by: toActor(row), at: row.at, text: row.text }));
  }

  private listImages(id: string): Image[] {
    return this.db
      .prepare<[string], ActorColumns & Omit<Image, 'by' | 'preview'> & { preview: 0 | 1 }>(
        `SELECT images.number AS file, images.name, type, size, width, height, preview, actor,
           claim, at, keys.name AS key_name
         FROM images LEFT JOIN keys ON keys.number = images.key
         WHERE task = ? ORDER BY images.number`,
      )
      .all(id)
      .map(({ actor, key_name, claim, preview, ...image }) => ({
        ...image,
        preview: preview === 1,
        by: toActor({ actor, key_name, claim }),
      }));
  }

  /** What the frame of each page shows. */
  getHome(): Pick<Home, 'timer' | 'has_tasks' | 'counts' | 'single_keys'> {
    return {
      timer: this.time.runningTimer(this.now().toISOString()),
      has_tasks: this.has('tasks'),
      counts: {
        keys: this.count('keys WHERE revoked_at IS NULL'),
        projects: this.count(`projects WHERE key NOT IN (${ARCHIVED_PROJECTS})`),
      },
      single_keys: !this.has(`settings WHERE name = 'single_keys' AND value = 'off'`),
    };
  }

  /** What the home page shows (SPEC.md, R-040). */
  getPlan(): Plan {
    const { milestones } = this.projects;
    const projects = this.projects.listOpen();
    const open = milestones.list(projects.map(({ key }) => key));
    return readPlan(this.db, projects, open, this.momentOf(this.now().toISOString()));
  }

  getProjectTasks(
    key: string,
    only: { milestone?: number | undefined; done?: 'all' | undefined },
  ): ProjectTasks {
    const { milestones } = this.projects;
    const { name, archived } = this.projects.page(key);
    if (only.milestone !== undefined) {
      milestones.require(key, only.milestone);
    }
    const moment = this.momentOf(this.now().toISOString());
    return {
      key,
      name,
      archived,
      ...readProjectTasks(this.db, key, only, moment),
      milestones: milestones.list([key]),
    };
  }

  listStartable(): Startable {
    const now = this.now().toISOString();
    return {
      tasks: this.db
        .prepare<[], TaskColumns>(`${TASKS} WHERE ${STARTABLE} ORDER BY ${WORK_ORDER}`)
        .all()
        .map((row) => ({ ...toRow(row, this.momentOf(now)), project_name: row.project_name })),
    };
  }

  setSingleKeys(isOn: boolean): void {
    this.change(() =>
      this.db
        .prepare(
          `INSERT INTO settings (name, value) VALUES ('single_keys', ?)
           ON CONFLICT (name) DO UPDATE SET value = excluded.value`,
        )
        .run(isOn ? 'on' : 'off'),
    );
  }

  private count(rows: string): number {
    return this.db.prepare<[], number>(`SELECT count(*) FROM ${rows}`).pluck().get() ?? 0;
  }

  private has(what: 'tasks' | `settings WHERE name = 'single_keys' AND value = 'off'`): boolean {
    return this.db.prepare(`SELECT 1 FROM ${what} LIMIT 1`).get() !== undefined;
  }

  /** In another state, the task goes to the end, or to a place there (SPEC.md, R-087). */
  private move(
    id: string,
    to: Category,
    doer: Doer,
    claim: number | null,
    at: string,
    more: {
      note?: string | undefined;
      position?: number | undefined;
      waits?: boolean;
    } = {},
  ): void {
    const { project, category: from } = this.findRow(id);
    this.time.recordActivity(id, at);
    this.db
      .prepare(
        `UPDATE tasks SET category = ?, since = ?, waits = NULL,
           status = ${defaultStatus('tasks.project')} WHERE id = ?`,
      )
      .run(to, at, to, id);
    if (STATE_OF[to] !== STATE_OF[from]) {
      // It is in the new state already, so its old number must not count there.
      this.db.prepare('UPDATE tasks SET position = 0 WHERE id = ?').run(id);
      this.db
        .prepare(`UPDATE tasks SET position = ${LAST_PLACE} WHERE id = ?`)
        .run(project, STATE_OF[to], id);
    }
    if (more.position !== undefined) {
      placeTask(this.db, id, { position: more.position });
    }
    this.recordMove(id, to, doer, claim, at, more);
  }

  private recordMove(
    id: string,
    to: Category,
    doer: Doer,
    claim: number | null,
    at: string,
    {
      note = '',
      waits = false,
      isUndo = false,
    }: { note?: string | undefined; waits?: boolean; isUndo?: boolean } = {},
  ): void {
    this.db
      .prepare(
        `INSERT INTO moves (task, category, actor, key, claim, at, note, waits, undone)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        to,
        doer.kind,
        doer.kind === 'agent' ? doer.key.number : null,
        claim,
        at,
        note,
        waits ? 1 : 0,
        isUndo ? 2 : 0,
      );
  }

  // The owner's moves. Each returns what takes it back, or null (SPEC.md, R-078).

  cancel(id: string, reason?: string): Undo | null {
    return this.change((at) => {
      const { category } = this.findRow(id);
      if (isFinished(category)) {
        const problem = `${id} is in ${categoryName(category)}, so you cannot cancel it.`;
        throw new Refusal('conflict', problem, 'Load the task again.', id);
      }
      return this.offerPlace(id, at, () => {
        this.moveAsOwner(id, 'cancelled', at, reason);
      });
    });
  }

  /** The owner drags a task to another place in its state. */
  placeTask(id: string, spot: Exclude<Spot<string>, { position: number }>): void {
    this.change((at) => {
      const other = 'before' in spot ? spot.before : spot.after;
      this.findRow(other);
      if (other === id) {
        return;
      }
      if (!this.listPlaceable(id).includes(other)) {
        const problem = `${id} and ${other} are not in the same state of one project any more.`;
        throw new Refusal('conflict', problem, 'Load the page again.', id);
      }
      this.changePlace(id, spot, { kind: 'owner' }, null, at);
    });
  }

  /** The owner moves a task to another state, to its end or beside one of its tasks (R-035). */
  moveToState(
    id: string,
    to: TaskState,
    beside?: Exclude<Spot<string>, { position: number }>,
  ): Undo | null {
    return this.change((at) => {
      const { category } = this.findRow(id);
      const isSame = STATE_OF[category] === to;
      return this.offerPlace(id, at, () => {
        if (!isSame) {
          this.moveAsOwner(id, CATEGORY_OF[to], at);
        }
        if (beside !== undefined) {
          this.placeTask(id, beside);
        }
      });
    });
  }

  /** The tasks among which this one has a place. The order of the finished ones is the time. */
  private listPlaceable(id: string, claim?: number): string[] {
    const { category } = this.findRow(id);
    if (STATE_OF[category] === 'done') {
      const problem = `${id} is in ${categoryName(category)}, where the newest task is first.`;
      throw new Refusal('not_allowed', problem, 'Leave position out.', id, claim);
    }
    return listBeside(this.db, id);
  }

  private changePlace(
    id: string,
    spot: Spot<string>,
    doer: Doer,
    claim: number | null,
    at: string,
  ): void {
    const placeOf = (): string =>
      String(this.listPlaceable(id, claim ?? undefined).indexOf(id) + 1);
    const old = placeOf();
    placeTask(this.db, id, spot);
    const now = placeOf();
    if (now !== old) {
      this.recordChange(id, { field: 'position', old, new: now }, doer, claim, at);
    }
  }

  /** What each move of the owner does, after it is allowed. */
  private moveAsOwner(id: string, to: Category, at: string, note?: string): void {
    this.move(id, to, { kind: 'owner' }, null, at, { note });
    this.endClaim(id, 'moved', at);
  }

  // Undo (SPEC.md, R-078)

  /** Takes one change of the owner back. Returns what the log calls the thing. */
  takeBack(word: string): string {
    return this.change(
      (at) => {
        const undo = this.undos.find(word, at);
        if (undo === undefined) {
          throw cannotUndo('The time for it is over, or it was taken back already.');
        }
        undo.run(at);
        return undo.id;
      },
      () => {
        this.undos.forget(word);
      },
    );
  }

  /** The last change of each value that an Undo of a move must find as it was. */
  private placeMark(id: string): string {
    return JSON.stringify(
      this.db
        .prepare(
          `SELECT (SELECT max(row) FROM moves WHERE task = :id) AS move,
             (SELECT max(row) FROM changes WHERE task = :id AND field = 'status') AS status,
             (SELECT max(row) FROM changes WHERE task = :id AND field = 'pull_requests') AS pulls`,
        )
        .get({ id }),
    );
  }

  /** Runs a move or a change of the status, and offers to take it back when this is possible. */
  private offerPlace(id: string, at: string, work: () => void): Undo | null {
    const { project, category: from, status: oldStatus, holder } = this.findRow(id);
    const position = STATE_OF[from] === 'done' ? 0 : listBeside(this.db, id).indexOf(id) + 1;
    const place = this.db
      .prepare<[string], Record<string, unknown>>(
        'SELECT category, status, since, waits FROM tasks WHERE id = ?',
      )
      .get(id);
    work();
    const { category, status, status_name } = this.findRow(id);
    const isSame = category === from && status === oldStatus;
    // A move ended the claim. After a change of the status alone, the agent still has the task.
    if (isSame || holder !== null) {
      return null;
    }
    const mark = this.placeMark(id);
    const isEnd = category !== from && ['completed', 'cancelled'].includes(category);
    const text = isEnd ? `${id} ${category}` : `${id} moved to ${status_name}`;
    const run = (now: string): void => {
      if (this.placeMark(id) !== mark) {
        throw cannotUndo(`${id} changed again.`, id);
      }
      const row = this.findRow(id);
      if (!this.projects.statuses.has(project, oldStatus, from)) {
        throw cannotUndo('The status from before does not exist any more.', id);
      }
      if (row.holder !== null) {
        throw cannotUndo(`An agent has ${id} now.`, id);
      }
      if (from === category) {
        this.setStatus(row, oldStatus, { kind: 'owner' }, null, now);
        return;
      }
      this.db
        .prepare(
          `UPDATE tasks SET category = :category, status = :status, since = :since,
             waits = :waits WHERE id = :id`,
        )
        .run({ ...place, id });
      if (STATE_OF[from] !== 'done') {
        // The same number, also when others changed the order since.
        placeTask(this.db, id, { position });
      }
      this.db
        .prepare(
          'UPDATE moves SET undone = 1 WHERE row = (SELECT max(row) FROM moves WHERE task = ?)',
        )
        .run(id);
      this.recordMove(id, from, { kind: 'owner' }, null, now, { isUndo: true });
    };
    return this.undos.add(at, text, { id, run });
  }

  /** Runs a change of one field, and offers to take it back. */
  private offerField(
    id: string,
    field: 'priority' | 'due',
    at: string,
    work: () => void,
  ): Undo | null {
    const lastChange = (): number | null | undefined =>
      this.db
        .prepare<[string, string], number | null>(
          'SELECT max(row) FROM changes WHERE task = ? AND field = ?',
        )
        .pluck()
        .get(id, field);
    const before = this.findRow(id)[field];
    work();
    if (this.findRow(id)[field] === before) {
      return null;
    }
    const mark = lastChange();
    const run = (now: string): void => {
      if (lastChange() !== mark) {
        throw cannotUndo(`${id} changed again.`, id);
      }
      this.saveChanges(this.findRow(id), { [field]: before }, { kind: 'owner' }, null, now);
    };
    const text = `${id} has another ${field === 'due' ? 'due date' : field}`;
    return this.undos.add(at, text, { id, run });
  }

  /** The owner edits a milestone. Only its date or its horizon can be taken back. */
  editMilestone(number: number, edit: MilestoneEdit): Undo | null {
    const { milestones } = this.projects;
    return this.change((at) => {
      const before = milestones.whenOf(number);
      const project = milestones.edit(number, edit);
      const turn = milestones.whenOf(number)?.turn;
      if (before === undefined || turn === before.turn) {
        return null;
      }
      const { target, horizon } = before;
      const run = (): void => {
        if (milestones.whenOf(number)?.turn !== turn) {
          throw cannotUndo(`Milestone ${number} changed again.`);
        }
        milestones.edit(number, target === null ? { horizon } : { target });
      };
      return this.undos.add(at, `${before.name} moved`, { id: project, run });
    });
  }

  // Boards, the roadmap and the calendar

  /** The board of one project or of all that are not archived, with the tasks of a filter. */
  getBoard(key?: string, { group, sort, more = 0, ...filter }: BoardAddress = {}): Board {
    const project = key === undefined ? null : this.projects.page(key);
    const moment = this.momentOf(this.now().toISOString());
    const place: Condition =
      project === null
        ? { where: `tasks.project NOT IN (${ARCHIVED_PROJECTS})`, values: [] }
        : { where: 'tasks.project = ?', values: [project.key] };
    const condition = join([place, filterCondition(this.db, filter, moment)], 'AND');
    const count = (...conditions: Condition[]): number => {
      const { where, values } = join(conditions, 'AND');
      return (
        this.db
          .prepare<(string | number)[], number>(`SELECT count(*) FROM tasks WHERE ${where}`)
          .pluck()
          .get(...values) ?? 0
      );
    };
    const cards = { ...condition, order: sort === undefined ? null : orderOf(sort), more };
    return {
      project:
        project === null
          ? null
          : { key: project.key, name: project.name, archived: project.archived },
      ...this.readBoard(
        moment,
        project === null ? 'all' : { projects: [project.key] },
        group,
        cards,
      ),
      total: count(condition),
      all: count(place),
      filtered: Object.values(filter).some((value) => value !== undefined),
      late: count(condition, { where: LATE, values: [todayOf(moment)] }),
    };
  }

  private momentOf(now: string): Moment {
    return { now, days: this.days };
  }

  /** The columns: those of the group, the statuses of the only project, or the categories. */
  private readBoard(
    moment: Moment,
    scope: ViewScope,
    group: ViewGroup | null | undefined,
    cards: BoardCards,
  ): Pick<Board, 'by' | 'columns'> {
    if (group !== null && group !== undefined) {
      return {
        by: group,
        columns: readGroups(this.db, moment, group, scope, cards, (key) => this.listPlaces(key)),
      };
    }
    const projects = scope !== 'all' && 'projects' in scope ? scope.projects : [];
    const one = projects.length === 1 ? projects[0] : undefined;
    const by = one === undefined ? 'category' : 'status';
    return { by, columns: readColumns(this.db, moment, this.listPlaces(one), by, cards) };
  }

  private listPlaces(project: string | undefined): Place[] {
    return project === undefined
      ? CATEGORIES.map((category) => ({
          column: category,
          name: categoryName(category),
          category,
        }))
      : this.projects.statuses
          .list(project)
          .map(({ status, name, category }) => ({ column: status, name, category }));
  }

  /**
   * The milestones of the projects of a scope that are not archived (SPEC.md, R-039). `counted`
   * selects the tasks of their progress.
   */
  getRoadmap(scope: ViewScope = 'all', counted?: Condition): Roadmap {
    const projects = this.projectsOf(scope);
    const milestones = this.projects.milestones.roadmap(
      projects.map(({ key }) => key),
      counted,
    );
    const today = this.days.toLocal(this.now().toISOString()).slice(0, 10);
    const rows = projects.map(({ key, name }) => ({
      project: { key, name },
      milestones: milestones
        .filter(({ project }) => project === key)
        .map(({ project: _, ...milestone }) => milestone),
    }));
    return {
      today,
      range: rangeOf([today, ...milestones.flatMap(({ target }) => target ?? [])]),
      next: nextOf(milestones, today),
      without: rows.flatMap((row) => (row.milestones.length === 0 ? [row.project] : [])),
      rows: rows.filter((row) => row.milestones.length > 0),
    };
  }

  /**
   * A month or a week (SPEC.md, R-037). `view` has the projects and the tasks of a saved view. The
   * targets follow the roadmap and the time follows the time page.
   */
  getCalendar(
    { span = 'month', date }: CalendarAddress,
    view?: { scope: ViewScope; selection: Selection },
  ): Calendar {
    const now = this.now();
    const today = this.days.toLocal(now.toISOString()).slice(0, 10);
    const { weeks, shown, ...grid } = gridOf(span, date ?? today);
    const scope = view?.scope ?? 'all';
    const tasks = view?.selection.condition ?? {
      where: `tasks.project NOT IN (${ARCHIVED_PROJECTS})`,
      values: [],
    };
    const order = view?.selection.order ?? null;
    const recorded = recordedDays(shown, today);
    const names = new Map(this.projectsOf(scope).map(({ key, name }) => [key, name]));
    const targets = this.projects.milestones
      .targets([...names.keys()], shown)
      .map(({ milestone, project, name, state, target }): Placed => [
        target,
        {
          kind: 'target',
          project,
          project_name: names.get(project) ?? project,
          milestone,
          name,
          state,
          actions: ['move'],
        },
      ]);
    const entries = new Map<string, CalendarEntry[]>();
    for (const [day, entry] of [
      ...targets,
      ...readDue(this.db, shown, today, tasks, order),
      ...readCompleted(this.db, this.days, recorded, tasks, order),
    ]) {
      const list = entries.get(day) ?? [];
      entries.set(day, list);
      list.push(entry);
    }
    const time = this.time.byDay(recorded, this.timeProjects(scope), now.getTime());
    const toDay = (date: string | null): CalendarDay | null => {
      if (date === null) {
        return null;
      }
      const own = time.get(date) ?? [];
      return { date, entries: entries.get(date) ?? [], time: own, total: totalOf(own) };
    };
    return { today, ...grid, weeks: weeks.map((week) => week.map(toDay)) };
  }

  /** A drag of a due date or of a target to another day. Returns the project. */
  moveInCalendar(move: CalendarMove): { project: string; undo: Undo | null } {
    return this.change((at) => {
      if (move.kind === 'target') {
        const project = this.projects.milestones.requireTarget(move.milestone);
        return { project, undo: this.editMilestone(move.milestone, { target: move.date }) };
      }
      const { task: id, date } = move;
      const { category, due, project } = this.findRow(id);
      const stays = (problem: string): Refusal => new Refusal('not_allowed', problem, '', id);
      if (category === 'completed' || category === 'cancelled') {
        throw stays(`${id} is ${category}. Its due date does not move.`);
      }
      if (due === null) {
        throw stays(`${id} has no due date any more.`);
      }
      const undo = this.offerField(id, 'due', at, () => {
        this.updateTask({ task: id, changes: { due: date } }, { kind: 'owner' });
      });
      return { project, undo };
    });
  }

  /** The projects of a scope that are not archived. */
  private projectsOf(scope: ViewScope): ProjectList['projects'] {
    return this.projects.list().projects.filter((project) => {
      if (scope === 'all') {
        return true;
      }
      return 'workspaces' in scope
        ? scope.workspaces.includes(project.workspace)
        : scope.projects.includes(project.key);
    });
  }

  /** The projects whose time a scope counts, also archived ones. Null for all. */
  private timeProjects(scope: ViewScope): string[] | null {
    if (scope === 'all') {
      return null;
    }
    if ('projects' in scope) {
      return scope.projects;
    }
    return this.db
      .prepare<[string], string>(
        'SELECT key FROM projects WHERE workspace IN (SELECT value FROM json_each(?))',
      )
      .pluck()
      .all(JSON.stringify(scope.workspaces));
  }

  /**
   * What the page of a view shows: the first tasks of a list, or the columns of a board. A given
   * sort orders a list in place of the stored one, which stays.
   */
  getView(
    number: number,
    { limit, more, sort, ...address }: ViewAddress & CalendarAddress,
  ): ViewPage {
    const { layout, ...view } = this.views.show(number);
    const page = {
      ...view,
      saved_sort: view.sort,
      actions: ['delete' as const],
      filter_statuses: this.views.statusNames(view.filter.statuses ?? []),
      filter_milestones: this.views.milestoneNames(view.filter.milestones ?? []),
    };
    const { condition, order } = this.views.selection(number);
    if (layout === 'list') {
      const { ids, groups } =
        view.group === null
          ? { ...this.find({ view: number, sort }), groups: null }
          : readGroupedList(this.db, view.group, view.scope, {
              ...condition,
              order: sort === undefined ? order : orderOf(sort),
            });
      const tasks = this.listRows(ids.slice(0, limit));
      return { ...page, sort: sort ?? view.sort, layout, tasks, groups, total: ids.length };
    }
    if (layout === 'roadmap') {
      return { ...page, layout, ...this.getRoadmap(view.scope, condition) };
    }
    if (layout === 'calendar') {
      const selection = { condition, order };
      return { ...page, layout, ...this.getCalendar(address, { scope: view.scope, selection }) };
    }
    const cards = { ...condition, order, more };
    const moment = this.momentOf(this.now().toISOString());
    return { ...page, layout, ...this.readBoard(moment, view.scope, view.group, cards) };
  }

  /** A move on a board by priority (SPEC.md, R-035). It changes the value as an edit does. */
  moveToPriority(id: string, priority: Priority): Undo | null {
    return this.change((at) =>
      this.offerField(id, 'priority', at, () => {
        this.updateTask({ task: id, changes: { priority } }, { kind: 'owner' });
      }),
    );
  }

  /**
   * Puts a task into a column of a board: a category, or a status of its project. Inside a
   * category, only the status changes, which is no move.
   */
  moveToColumn(id: string, column: Place['column']): Undo | null {
    return this.change((at) => {
      const row = this.findRow(id);
      const to = this.categoryAt(row, column);
      return this.offerPlace(id, at, () => {
        if (to !== row.category) {
          this.moveAsOwner(id, to, at);
        }
        if (typeof column === 'number') {
          this.setStatus(this.findRow(id), column, { kind: 'owner' }, null, at);
        }
      });
    });
  }

  // Changes of several tasks

  /**
   * Where the owner can move all these tasks: each of them is there already or can go there, and
   * not all are there. Tasks of one project have its statuses as targets, others the categories.
   * Only tasks of one project have milestones in common, and all can lose theirs.
   */
  getChoices(ids: string[]): TaskChoices {
    const rows = ids.map((id) => this.findRow(id));
    const project = rows[0]?.project;
    const one = rows.every((row) => row.project === project) ? project : undefined;
    const columns = this.listPlaces(one).flatMap((place) => {
      const isThere = (row: TaskColumns): boolean =>
        place.column === (one === undefined ? row.category : row.status);
      return rows.every(isThere) ? [] : [place];
    });
    const own = one === undefined ? [] : this.projects.milestones.choices(one);
    const milestones = [
      ...own.map(({ milestone, name }) => ({ milestone, name })),
      { milestone: null, name: 'None' },
    ].filter(({ milestone }) => !rows.every((row) => row.milestone === milestone));
    return { columns, milestones };
  }

  /**
   * Changes several tasks, each as the change of one does, completely or not at all. The answer
   * says which tasks moved and which got another value.
   */
  changeTasks(
    ids: string[],
    { column, priority, due, milestone }: BulkChanges,
  ): { id: string; isMoved: boolean; isEdited: boolean }[] {
    const changes: TaskChanges = {
      ...(priority === undefined ? {} : { priority }),
      ...(due === undefined ? {} : { due }),
      ...(milestone === undefined ? {} : { milestone }),
    };
    return this.change(() =>
      ids.map((id) => {
        const before = this.findRow(id);
        try {
          if (column !== undefined) {
            this.moveToColumn(id, column);
          }
          const moved = this.findRow(id);
          if (Object.keys(changes).length > 0) {
            this.updateTask({ task: id, changes }, { kind: 'owner' });
          }
          const after = this.findRow(id);
          return {
            id,
            isMoved: moved.category !== before.category || moved.status !== before.status,
            isEdited:
              after.priority !== moved.priority ||
              after.due !== moved.due ||
              after.milestone !== moved.milestone,
          };
        } catch (error) {
          // The owner must know which of the tasks refused.
          if (error instanceof Refusal && !error.message.includes(id)) {
            throw new Refusal(error.code, `${id}: ${error.message}`, error.next, id);
          }
          throw error;
        }
      }),
    );
  }

  private categoryAt({ project }: TaskColumns, column: Category | number): Category {
    return typeof column === 'number' ? this.projects.statuses.categoryOf(project, column) : column;
  }

  /**
   * An agent moves a task that nobody holds, and reopens a finished one (SPEC.md, Table 2).
   * Returns why nobody can start the task after the move, if there is a reason.
   */
  moveTask(
    { task, to, reason, position }: ToolInput<'move_task'>,
    key: AgentKey,
  ): string | undefined {
    return this.change((at) => {
      const row = this.findRow(task);
      const { category } = row;
      if (row.holder !== null) {
        throw new Refusal(
          'already_claimed',
          holderText(row, isStale(row.active_at, at)),
          'If you are the holder, call release_task. If not, leave the task alone.',
          task,
        );
      }
      if (category === to) {
        throw new Refusal(
          'not_allowed',
          `${task} is in ${categoryName(category)} already.`,
          'To change only its place, call update_task with changes.position.',
          task,
        );
      }
      if (isFinished(category) && reason === undefined) {
        throw new Refusal(
          'invalid_input',
          `reason: is required, because ${task} is in ${categoryName(category)}.`,
          'Say in reason why the work must go on.',
          task,
        );
      }
      this.move(task, to, { kind: 'agent', key }, null, at, { note: reason, position });
      if (this.projects.isArchived(row.project)) {
        return `${task} belongs to an archived project`;
      }
      const open = this.openBlockers(task);
      return open.length === 0 ? undefined : `${task} waits for ${open.join(', ')}`;
    });
  }

  /** Returns the number of the claim, when the agent held one. */
  cancelTask(input: ToolInput<'cancel_task'>, key: AgentKey): number | undefined {
    return this.change((at) => {
      const row = this.findRow(input.task);
      const { id, category, holder } = row;
      if (isFinished(category)) {
        throw new Refusal(
          'not_allowed',
          `${id} is in ${categoryName(category)}, so you cannot cancel it.`,
          'Call next_task for another task.',
          id,
        );
      }
      const claim =
        input.claim_id === undefined ? undefined : this.findClaimOf(id, input.claim_id, key);
      if (claim === undefined && holder !== null) {
        const stale = isStale(row.active_at, at);
        throw new Refusal(
          'already_claimed',
          `${holderText(row, stale)} Only the holder of the claim can cancel it.`,
          `If you are the holder, send your claim_id. If not, ${stale ? 'call start_task with take_over: true first' : 'leave the task alone'}.`,
          id,
        );
      }
      const doer: Doer = { kind: 'agent', key };
      this.move(id, 'cancelled', doer, claim?.number ?? null, at, { note: input.reason });
      this.endClaim(id, 'moved', at);
      return claim?.number;
    });
  }

  // Claims. One transaction for each call, so only one agent gets a task.

  /**
   * All tasks that a query and a filter select, of a view or of all. Without a filter and a view,
   * also the items of the Dump that have the words. `kinds` says what to look for.
   */
  find({
    view,
    kinds,
    ...input
  }: {
    query?: string | undefined;
    kinds?: FindKind[] | undefined;
    filter?: Filter | undefined;
    view?: number | undefined;
    sort?: ViewSort | undefined;
  }): Found & FoundIdeas & { milestones: number[]; comments: number[] } {
    const isLimited = view !== undefined || input.filter !== undefined;
    const wanted: FindKind[] = kinds ?? (isLimited ? ['task'] : ['task', 'milestone', 'idea']);
    const hasTasks = wanted.includes('task');
    const select = (query?: string): Found =>
      findTasks(
        this.db,
        { ...input, query, view: view === undefined ? undefined : this.views.selection(view) },
        { now: this.now().toISOString(), days: this.days },
      );
    const tasks = hasTasks ? select(input.query) : { ids: [], opens: null };
    return {
      ...tasks,
      milestones: findMilestones(this.db, input.query, wanted),
      ...findIdeas(this.db, input.query, wanted),
      // The words are in the comment, and the filter is about its task.
      comments: hasTasks
        ? findComments(this.db, input.query, isLimited ? select().ids : undefined)
        : [],
    };
  }

  /** The descriptions of these tasks. */
  listDescriptions(ids: string[]): Map<string, string> {
    return new Map(
      this.db
        .prepare<[string], { id: string; description: string }>(
          'SELECT id, description FROM tasks WHERE id IN (SELECT value FROM json_each(?))',
        )
        .all(JSON.stringify(ids))
        .map(({ id, description }) => [id, description]),
    );
  }

  /** These comments, the newest first. */
  listFoundComments(numbers: number[]): (Comment & { task: string })[] {
    return this.db
      .prepare<[string], ActorColumns & Omit<Comment, 'by'> & { task: string }>(
        `SELECT comments.number, task, text, actor, claim, at, name AS key_name
         FROM comments LEFT JOIN keys ON keys.number = comments.key
         WHERE comments.number IN (SELECT value FROM json_each(?))
         ORDER BY comments.number DESC`,
      )
      .all(JSON.stringify(numbers))
      .map((row) => ({
        number: row.number,
        task: row.task,
        by: toActor(row),
        at: row.at,
        text: row.text,
      }));
  }

  /** The rows of these tasks, in their order. */
  listRows(ids: string[]): TaskRow[] {
    const now = this.now().toISOString();
    const rows = new Map(
      this.db
        .prepare<[string], TaskColumns>(
          `${TASKS} WHERE tasks.id IN (SELECT value FROM json_each(?))`,
        )
        .all(JSON.stringify(ids))
        .map((row) => [row.id, toRow(row, this.momentOf(now))]),
    );
    return ids.flatMap((id) => rows.get(id) ?? []);
  }

  /** The tasks that `next_task` can take from: all, or those of a view, a project or a label. */
  private selection(
    { project, label, view }: ToolInput<'next_task'>,
    filter: Filter,
    now: string,
  ): Condition {
    if (project !== undefined) {
      this.projects.find(project);
    }
    const limited = filterCondition(
      this.db,
      {
        ...filter,
        ...(project === undefined ? {} : { projects: [project] }),
        ...(label === undefined ? {} : { labels: [label] }),
      },
      { now, days: this.days },
    );
    return view === undefined
      ? limited
      : join([limited, this.views.selection(view).condition], 'AND');
  }

  /** Claims the first startable task in the order of the owner. */
  nextTask(limit: ToolInput<'next_task'>, key: AgentKey): NewClaim | undefined {
    return this.change((at) => {
      const { where, values } = this.selection(limit, {}, at);
      const id = this.db
        .prepare<(string | number)[], string>(
          `SELECT id FROM tasks WHERE ${where} AND ${STARTABLE}
           ORDER BY ${WORK_ORDER} LIMIT 1`,
        )
        .pluck()
        .get(...values);
      return id === undefined ? undefined : this.claim(id, 'ready', key, at);
    });
  }

  /** The first stale tasks in the order of work, and how many there are. */
  listStale(limit: ToolInput<'next_task'>): { tasks: TaskRow[]; total: number } {
    const now = this.now().toISOString();
    // The condition of `find`, so that both list the same tasks.
    const { where, values } = this.selection(limit, { claim: 'stale' }, now);
    const stale = this.db
      .prepare<(string | number)[], TaskColumns>(
        `${TASKS} WHERE ${where} AND for_owner = 0 AND tasks.project NOT IN (${ARCHIVED_PROJECTS})
         ORDER BY ${WORK_ORDER}`,
      )
      .all(...values);
    return {
      tasks: stale.slice(0, STALE_LIST).map((row) => toRow(row, this.momentOf(now))),
      total: stale.length,
    };
  }

  /** Claims a task of Backlog or Ready, or continues the work of an agent that is silent. */
  startTask(input: ToolInput<'start_task'>, key: AgentKey): NewClaim {
    return this.change((at) => {
      const row = this.findRow(input.task);
      const { id, category, holder } = row;
      const isWaiting = category === 'backlog' || category === 'ready';
      if (isFinished(category)) {
        throw new Refusal(
          'not_startable',
          `${id} is in ${categoryName(category)}, so nobody can start it.`,
          'Call next_task for another task.',
          id,
        );
      }
      if (isWaiting && row.blocked === 1) {
        const open = this.openBlockers(id);
        throw new Refusal(
          'not_startable',
          `${id} waits for ${open.join(', ')}, so nobody can start it.`,
          'Call next_task for another task, or start_task for one that it waits for.',
          id,
        );
      }
      const stale = isStale(row.active_at, at);
      const isArchived = this.projects.isArchived(row.project);
      if (holder !== null && (!stale || input.take_over !== true)) {
        throw new Refusal(
          'already_claimed',
          holderText(row, stale),
          stale && !isArchived && row.for_owner === 0
            ? 'Call start_task with take_over: true to continue this work.'
            : 'Call next_task for another task.',
          id,
        );
      }
      // Each case that is left would claim. The holder of a claim goes on without this call.
      if (isArchived) {
        throw new Refusal(
          'not_startable',
          `${id} belongs to an archived project, so nobody can start it.`,
          'Call next_task for another task.',
          id,
        );
      }
      if (row.for_owner === 1) {
        throw new Refusal(
          'not_startable',
          `${id} is for the owner only, so nobody can start it.`,
          'If the owner asks you to do it, call update_task with for_owner: false first.',
          id,
        );
      }
      if (holder !== null) {
        this.endClaim(id, 'taken_over', at);
      }
      return this.claim(id, category, key, at);
    });
  }

  private claim(id: string, category: Category, key: AgentKey, at: string): NewClaim {
    const claimId = newSecret('clm_');
    const claim =
      this.db
        .prepare<[string, string, string, number, string, string, string], number>(
          `INSERT INTO claims (task, number, secret_hash, key, started_at, active_at,
             active_category)
           VALUES (?, (SELECT count(*) + 1 FROM claims WHERE task = ?), ?, ?, ?, ?, ?)
           RETURNING number`,
        )
        .pluck()
        .get(id, id, hashSecret(claimId), key.number, at, at, category) ?? 0;
    if (category === 'backlog' || category === 'ready') {
      this.move(id, 'active', { kind: 'agent', key }, claim, at);
    } else {
      // Only who works changes. The task does not wait for its merge any more.
      this.endWait(id);
      this.recordMove(id, category, { kind: 'agent', key }, claim, at);
    }
    return { task: this.getTask(id), claimId, claim };
  }

  private endClaim(id: string, reason: EndReason, at: string): void {
    this.time.recordActivity(id, at);
    this.db
      .prepare('UPDATE claims SET ended_at = ?, end_reason = ? WHERE task = ? AND ended_at IS NULL')
      .run(at, reason, id);
  }

  /** Each activity keeps the claim of the task from being stale (SPEC.md, R-021). */
  private touch(id: string, at: string): void {
    this.time.recordActivity(id, at);
  }

  private addNote(
    { task, number }: { task: string; number: number | null },
    kind: StoredNote['kind'],
    text: string,
    key: AgentKey,
    at: string,
  ): void {
    this.db
      .prepare(
        `INSERT INTO notes (task, kind, text, actor, key, claim, at)
         VALUES (?, ?, ?, 'agent', ?, ?, ?)`,
      )
      .run(task, kind, text, key.number, number, at);
  }

  logProgress(input: ToolInput<'log_progress'>, key: AgentKey): Claim & { version: number } {
    return this.change((at) => {
      const claim = this.findClaim(input.claim_id, key);
      if (input.note !== undefined) {
        this.addNote(claim, 'progress', input.note, key, at);
      }
      const row = this.findRow(claim.task);
      const items = JSON.parse(row.checklist) as ChecklistItem[];
      const checklist = tickItems(claim.task, items, input.tick ?? []);
      const doer: Doer = { kind: 'agent', key };
      const version = this.saveChanges(row, { checklist }, doer, claim.number, at);
      this.touch(claim.task, at);
      return { ...claim, version };
    });
  }

  releaseTask(input: ToolInput<'release_task'>, key: AgentKey): Claim {
    return this.change((at) => {
      const claim = this.findClaim(input.claim_id, key);
      this.addNote(claim, 'release', input.note, key, at);
      const category = input.to ?? 'ready';
      this.move(claim.task, category, { kind: 'agent', key }, claim.number, at);
      this.endClaim(claim.task, 'released', at);
      return { ...claim, category };
    });
  }

  private endedText(claim: Claim, reason: EndReason | null): string {
    switch (reason) {
      case 'released':
        return `You released ${claim.task}, so your claim has ended.`;
      case 'taken_over': {
        const name = this.db
          .prepare<[string, number], string>(
            `SELECT name FROM claims JOIN keys ON keys.number = claims.key
             WHERE task = ? AND claims.number = ?`,
          )
          .pluck()
          .get(claim.task, claim.number + 1);
        return `${name ?? 'Another agent'} took ${claim.task} over after two hours of silence.`;
      }
      case 'finished':
        return `You finished ${claim.task}, so your claim has ended.`;
      case 'moved':
      case null:
        return `Your claim on ${claim.task} has ended. The task is now in ${categoryName(claim.category)}.`;
    }
  }

  /** A claim belongs to one key, so another key cannot use it, also when it knows the secret. */
  private findClaim(claimId: string, key: AgentKey): Claim {
    const claim = this.db
      .prepare<[string, number], Claim & { ended_at: string | null; end_reason: EndReason | null }>(
        `SELECT claims.task, claims.number, claims.ended_at, claims.end_reason, tasks.category
         FROM claims JOIN tasks ON tasks.id = claims.task
         WHERE secret_hash = ? AND claims.key = ?`,
      )
      .get(hashSecret(claimId), key.number);
    if (claim === undefined) {
      throw new Refusal(
        'claim_ended',
        'This claim_id does not exist.',
        'Use the claim_id that next_task or start_task gave you. If you hold no claim, leave it out where it is optional.',
      );
    }
    if (claim.ended_at !== null) {
      throw new Refusal(
        'claim_ended',
        this.endedText(claim, claim.end_reason),
        'Stop the work on this task. Call next_task for a new one.',
        claim.task,
        claim.number,
      );
    }
    return claim;
  }

  /** A `claim_id` that comes with a task must be the claim of this task (SPEC.md, R-020). */
  private findClaimOf(id: string, claimId: string, key: AgentKey): Claim {
    const claim = this.findClaim(claimId, key);
    if (claim.task !== id) {
      throw new Refusal(
        'claim_ended',
        `This claim_id belongs to ${claim.task}, not to ${id}.`,
        'Send no claim_id, or the one of this task.',
        id,
      );
    }
    return claim;
  }

  /** The number of the claim that an agent sent with a task. */
  private readClaim(id: string, claimId: string | undefined, doer: Doer): number | undefined {
    return claimId === undefined || doer.kind !== 'agent'
      ? undefined
      : this.findClaimOf(id, claimId, doer.key).number;
  }

  // Comments and images. They change neither the category nor the version of a task.

  addComment(
    { task, text, claim_id }: Pick<ToolInput<'comment'>, 'task' | 'text' | 'claim_id'>,
    doer: Doer,
  ): { number: number; category: Category; claim: number | undefined } {
    return this.change((at) => {
      const { category } = this.findRow(task);
      const claim = this.readClaim(task, claim_id, doer);
      const { lastInsertRowid } = this.db
        .prepare(
          'INSERT INTO comments (task, text, actor, key, claim, at) VALUES (?, ?, ?, ?, ?, ?)',
        )
        .run(
          task,
          text,
          doer.kind,
          doer.kind === 'agent' ? doer.key.number : null,
          claim ?? null,
          at,
        );
      if (claim !== undefined) {
        this.touch(task, at);
      }
      return { number: Number(lastInsertRowid), category, claim };
    });
  }

  /** Leaves only the entry that something was deleted, like `deleteTask`. */
  deleteComment(number: number): { task: string; isGone: boolean } {
    let isGone = false;
    const remove = (at: string): string => {
      const id = this.db
        .prepare<[number], string>('DELETE FROM comments WHERE number = ? RETURNING task')
        .pluck()
        .get(number);
      const task = this.recordDeletion('comment', number, id, at);
      this.scrubSearch();
      return task;
    };
    const task = this.change(remove, () => {
      isGone = clearLog(this.db);
    });
    return { task, isGone };
  }

  deleteImage(number: number): { task: string; isGone: boolean } {
    let isGone = false;
    const remove = (at: string): string => {
      this.db.prepare('DELETE FROM addresses WHERE image = ?').run(number);
      const id = this.db
        .prepare<[number], string>('DELETE FROM images WHERE number = ? RETURNING task')
        .pluck()
        .get(number);
      const task = this.recordDeletion('image', number, id, at);
      this.scrubSearch();
      return task;
    };
    const task = this.change(remove, () => {
      this.files.removeDeleted([number]);
      isGone = clearLog(this.db);
    });
    return { task, isGone };
  }

  /**
   * The index of the search keeps parts of deleted words where its pages divide, also with
   * secure-delete. Only a new index from the stored entries has none (SPEC.md, R-006).
   */
  private scrubSearch(): void {
    this.db.prepare(`INSERT INTO search (search) VALUES ('rebuild')`).run();
  }

  private recordDeletion(
    kind: 'comment' | 'image',
    number: number,
    task: string | undefined,
    at: string,
  ): string {
    if (task === undefined) {
      throw new Refusal('not_found', `There is no ${kind} ${number}.`, 'Load the task again.');
    }
    this.db
      .prepare(
        `INSERT INTO deletions (kind, project, actor, at, task)
         VALUES (?, (SELECT project FROM tasks WHERE id = ?), 'owner', ?, ?)`,
      )
      .run(kind, task, at, task);
    return task;
  }

  /** The secret of a one-time address for one new image of a task, or one new file of an item. */
  prepareUpload(
    { task, idea, name, size, claim_id }: ToolInput<'prepare_upload'>,
    key: AgentKey,
  ): { token: string; expiresAt: string; claim: number | undefined } {
    return this.change((at) => {
      if (task === undefined) {
        if (idea !== undefined) {
          this.ideas.requireRoom(idea);
        }
        const target = { kind: 'item_upload', idea, name, size } as const;
        return { ...this.addAddress(target, key, at), claim: undefined };
      }
      this.findRow(task);
      const claim = this.readClaim(task, claim_id, { kind: 'agent', key });
      if (claim !== undefined) {
        this.touch(task, at);
      }
      const target = { kind: 'task_upload', task, claim: claim ?? null, name, size } as const;
      return { ...this.addAddress(target, key, at), claim };
    });
  }

  private addAddress(
    target: OnceTarget,
    key: AgentKey,
    at: string,
  ): { token: string; expiresAt: string } {
    this.db.prepare('DELETE FROM addresses WHERE at <= ?').run(this.oldestAddress());
    const token = newSecret('');
    const { task, idea, idea_file, image, name, size, claim } = toColumns(target);
    this.db
      .prepare(
        `INSERT INTO addresses (token_hash, key, task, idea, idea_file, image, name, size, claim, at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(hashSecret(token), key.number, task, idea, idea_file, image, name, size, claim, at);
    return { token, expiresAt: new Date(Date.parse(at) + ADDRESS_AGE).toISOString() };
  }

  private oldestAddress(): string {
    return new Date(this.now().getTime() - ADDRESS_AGE).toISOString();
  }

  /** An address that still works. It ends with its use, after ten minutes, and with its key. */
  findAddress(token: string): OnceAddress | undefined {
    const row = this.db
      .prepare<[string, string], AddressColumns & { key_number: number; key_name: string }>(
        `SELECT task, claim, image, idea_file, addresses.name, addresses.size,
           coalesce(addresses.idea, (SELECT idea FROM idea_files WHERE number = idea_file)) AS idea,
           keys.number AS key_number, keys.name AS key_name
         FROM addresses JOIN keys ON keys.number = addresses.key
         WHERE token_hash = ? AND at > ? AND revoked_at IS NULL`,
      )
      .get(hashSecret(token), this.oldestAddress());
    if (row === undefined) {
      return undefined;
    }
    const { key_number, key_name, ...columns } = row;
    return { ...toTarget(columns), key: { number: key_number, name: key_name } };
  }

  /** Uses an address up. Of two uses at the same moment, one gets it. */
  useAddress(token: string): OnceAddress | undefined {
    return this.db
      .transaction(() => {
        const address = this.findAddress(token);
        this.db.prepare('DELETE FROM addresses WHERE token_hash = ?').run(hashSecret(token));
        return address;
      })
      .immediate();
  }

  /** Stores an image that is received and checked. The task or the key can be gone by now. */
  addImage(
    task: string,
    name: string,
    image: NewImage,
    doer: Doer,
    claim: number | null = null,
  ): number {
    const store = (at: string, keep: (number: number) => void): number => {
      this.findRow(task);
      if (doer.kind === 'agent') {
        requireWorkingKey(this.db, doer.key, task);
      }
      const { lastInsertRowid } = this.db
        .prepare(
          `INSERT INTO images
             (task, name, type, size, width, height, preview, actor, key, claim, at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          task,
          name,
          image.type,
          image.size,
          image.width,
          image.height,
          image.preview === undefined ? 0 : 1,
          doer.kind,
          doer.kind === 'agent' ? doer.key.number : null,
          claim,
          at,
        );
      const number = Number(lastInsertRowid);
      keep(number);
      return number;
    };
    return this.files.store(
      image,
      (keep) => this.change((at) => store(at, keep)),
      () => this.listImageNumbers(),
    );
  }

  getImage(number: number): Image & { task: string } {
    const task = this.db
      .prepare<[number], string>('SELECT task FROM images WHERE number = ?')
      .pluck()
      .get(number);
    const image =
      task === undefined ? undefined : this.listImages(task).find(({ file }) => file === number);
    if (task === undefined || image === undefined) {
      throw new Refusal(
        'not_found',
        `There is no file ${number}.`,
        'Call get_task to see the images of a task.',
      );
    }
    return { ...image, task };
  }

  /** The image, and the secret of a one-time address for its original. No page shows a change. */
  shareImage(
    number: number,
    key: AgentKey,
  ): { image: Image & { task: string }; token: string; expiresAt: string } {
    return this.db
      .transaction(() => {
        const image = this.getImage(number);
        const at = this.now().toISOString();
        const target = { kind: 'image', task: image.task, image: number } as const;
        return { image, ...this.addAddress(target, key, at) };
      })
      .immediate();
  }

  /** Like `shareImage`, for a file of an item of the Dump. The two have numbers of their own. */
  shareIdeaFile(
    number: number,
    key: AgentKey,
  ): { idea: number; file: IdeaFile; token: string; expiresAt: string } {
    return this.db
      .transaction(() => {
        const { idea, file } = this.ideas.findFile(number);
        const at = this.now().toISOString();
        const target = { kind: 'item_file', idea, file: number } as const;
        return { idea, file, ...this.addAddress(target, key, at) };
      })
      .immediate();
  }

  /** The numbers of all images, to find files that belong to none. */
  listImageNumbers(): number[] {
    return this.db.prepare<[], number>('SELECT number FROM images').pluck().all();
  }

  // Time

  /** Returns the other task whose timer this ends. */
  startTimer(id: string): string | null {
    return this.change((at) => {
      this.findRow(id);
      return this.time.startTimer(id, at);
    });
  }

  stopTimer(id: string): void {
    this.change((at) => {
      this.findRow(id);
      this.time.stopTimer(id, at);
    });
  }

  /** Returns the task of the entry. */
  correctTime(number: number, change: TimeChange): string {
    return this.change((at) => this.time.correct(number, change, at));
  }

  deleteTime(number: number): string {
    return this.change(() => this.time.delete(number));
  }

  /** Without a moment, the report is about now. It returns the moment for the next part. */
  reportTime(
    period: Period,
    project: string | undefined,
    moment: number | undefined,
  ): { report: TimeReport; now: number } {
    if (project !== undefined) {
      this.projects.find(project);
    }
    const now = moment ?? this.now().getTime();
    return { report: this.time.report(period, project, now), now };
  }

  getTimePage(period: Period | undefined, project: string | undefined): TimePage {
    if (project !== undefined) {
      this.projects.find(project);
    }
    return this.time.page(period, project, this.now().toISOString());
  }

  // Pull requests. Docket reads GitHub before a change and never inside of one. So a change checks
  // again what the read was for.

  /** What GitHub must be asked for before a task is finished. */
  prepareFinish(input: ToolInput<'finish_task'>, key: AgentKey): Finish {
    this.checkFinish(input, key, this.now().toISOString());
    return {
      addresses: input.pull_requests ?? this.listLinked(input.task).map(({ address }) => address),
      before: this.finishMark(input.task),
    };
  }

  /** What GitHub must be asked for before an edit. */
  listPullsToLink(
    { task, changes, claim_id }: Pick<ToolInput<'update_task'>, 'task' | 'changes' | 'claim_id'>,
    doer: Doer,
  ): string[] {
    this.findRow(task);
    this.readClaim(task, claim_id, doer);
    return changes.pull_requests ?? [];
  }

  private listLinked(id: string): StoredPull[] {
    return this.db
      .prepare<[string], StoredPull>(
        `SELECT pulls.* FROM task_pulls JOIN pulls ON number = pull WHERE task = ? ORDER BY place`,
      )
      .all(id);
  }

  /** The linked ones. A task that waits for its merge has what could stop it (SPEC.md, R-029). */
  private listPullRequests({ id, waits }: TaskColumns): PullRequest[] {
    return this.listLinked(id).map((pull) => {
      const { address, title, state, checks, head, files, added, removed } = pull;
      return {
        url: address,
        name: pullName(address),
        title,
        state,
        checks,
        head,
        size:
          files === null || added === null || removed === null ? null : { files, added, removed },
        warnings: waits === null ? [] : pullWarnings(pull),
      };
    });
  }

  /** Refuses the change when GitHub does not show one of them. */
  private checkRead(id: string, addresses: string[], reads: Reads | undefined): void {
    for (const address of addresses) {
      if (reads?.pulls.get(address.toLowerCase()) === undefined) {
        throw new Refusal(
          'not_found',
          `GitHub does not show ${address} with its checks to Docket.`,
          'Check the address. If it is right, tell the owner that the token cannot read it.',
          id,
        );
      }
    }
  }

  /** Replaces the whole list. Another list ends the wait for the merge (SPEC.md, R-025). */
  private linkPulls(
    id: string,
    addresses: string[],
    reads: Reads | undefined,
    doer: Doer,
    claim: number | null,
    at: string,
  ): void {
    this.checkRead(id, addresses, reads);
    const old = this.listLinked(id).map(({ address }) => address);
    const names = (list: string[]): string =>
      JSON.stringify(list.map((address) => address.toLowerCase()).sort());
    if (names(old) === names(addresses)) {
      return;
    }
    this.db.prepare('DELETE FROM task_pulls WHERE task = ?').run(id);
    addresses.forEach((address, place) => {
      const read = reads?.pulls.get(address.toLowerCase());
      this.db
        .prepare(
          `INSERT INTO pulls (address, title, state, head, checks, files, added, removed)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT DO NOTHING`,
        )
        .run(
          address,
          read?.title,
          read?.state,
          read?.head,
          read?.checks,
          read?.files,
          read?.added,
          read?.removed,
        );
      this.db
        .prepare(
          `INSERT INTO task_pulls (task, pull, place)
           VALUES (?, (SELECT number FROM pulls WHERE address = ?), ?)`,
        )
        .run(id, address, place);
    });
    const linked = this.listLinked(id).map(({ address }) => address);
    const change = {
      field: 'pull_requests' as const,
      old: old.join('\n'),
      new: linked.join('\n'),
    };
    this.recordChange(id, change, doer, claim, at);
    this.endWait(id);
    this.forgetPulls();
  }

  /** The title comes from outside, so it goes with the last task that needs it. */
  private forgetPulls(): void {
    this.db.exec('DELETE FROM pulls WHERE number NOT IN (SELECT pull FROM task_pulls)');
  }

  private endWait(id: string): void {
    this.db.prepare('UPDATE tasks SET waits = NULL WHERE id = ?').run(id);
  }

  /** Saves what GitHub said, except when a read that started later is saved already. */
  saveReads({ order, pulls }: Reads): void {
    this.change(() => {
      for (const [address, read] of pulls) {
        if (order < (this.newest.get(address) ?? 0)) {
          continue;
        }
        this.newest.set(address, order);
        const old = this.db
          .prepare<[string], StoredPull>('SELECT * FROM pulls WHERE address = ?')
          .get(address);
        if (old === undefined) {
          continue;
        }
        const now = { ...old, ...(read ?? { state: 'unreadable' as const }) };
        if (JSON.stringify(now) !== JSON.stringify(old)) {
          this.db
            .prepare(
              `UPDATE pulls SET title = :title, state = :state, head = :head, checks = :checks,
                 files = :files, added = :added, removed = :removed WHERE number = :number`,
            )
            .run(now);
        }
      }
    });
  }

  getAbout(about: Pick<About, 'version' | 'since' | 'online'>): About {
    return readAbout(this.db, { ...about, zone: this.days.zone });
  }

  /** How many pull requests are open, of the tasks that Docket still reads them for. */
  countOpenPulls(): number {
    return (
      this.db
        .prepare<[], number>(
          `SELECT count(*) FROM pulls WHERE state IN ('open', 'draft')
             AND number IN (
               SELECT pull FROM task_pulls JOIN tasks ON id = task
               WHERE category NOT IN ('completed', 'cancelled'))`,
        )
        .pluck()
        .get() ?? 0
    );
  }

  /** The pull requests of the open tasks, those that a task waits for first. */
  listWatched(): { addresses: string[]; waits: Wait[] } {
    const waits = this.db
      .prepare<[], Wait>(
        'SELECT id AS task, waits AS wait FROM tasks WHERE waits IS NOT NULL ORDER BY since, row',
      )
      .all();
    const addresses = this.db
      .prepare<[], string>(
        `SELECT address FROM task_pulls JOIN pulls ON number = pull JOIN tasks ON id = task
         WHERE category NOT IN ('completed', 'cancelled')
         ORDER BY waits IS NULL, since, tasks.row, place`,
      )
      .pluck()
      .all();
    return { addresses: [...new Set(addresses)], waits };
  }

  /**
   * Uses the answers of GitHub. A task is finished when each of its pull requests is merged, with
   * any commit, but only if it still waits for the merge that the read was started for.
   */
  applyReads(reads: Reads, waits: Wait[]): string[] {
    this.saveReads(reads);
    return waits.flatMap(({ task, wait }) =>
      this.change((at) => {
        const current = this.db
          .prepare<[string], number | null>('SELECT waits FROM tasks WHERE id = ?')
          .pluck()
          .get(task);
        const isMerged = this.listLinked(task).every(
          ({ address }) => reads.pulls.get(address.toLowerCase())?.state === 'merged',
        );
        if (current !== wait || !isMerged) {
          return [];
        }
        this.move(task, 'completed', { kind: 'system' }, null, at);
        return [task];
      }),
    );
  }

  /** What must not change while Docket reads GitHub for `finish_task`. */
  private finishMark(id: string): string {
    return JSON.stringify(
      this.db
        .prepare(
          `SELECT (SELECT max(row) FROM moves WHERE task = :id) AS move,
             (SELECT max(row) FROM changes WHERE task = :id AND field = 'pull_requests') AS pulls`,
        )
        .get({ id }),
    );
  }

  /** Whether this session can finish the task (SPEC.md, Table 2). Returns its claim. */
  private checkFinish(
    { task: id, claim_id }: Pick<ToolInput<'finish_task'>, 'task' | 'claim_id'>,
    key: AgentKey,
    at: string,
  ): Claim | undefined {
    const row = this.findRow(id);
    const claim = claim_id === undefined ? undefined : this.findClaimOf(id, claim_id, key);
    if (isFinished(row.category)) {
      throw new Refusal(
        'not_allowed',
        `${id} is in ${categoryName(row.category)} already.`,
        'If its work must go on, call move_task with a reason.',
        id,
      );
    }
    if (claim === undefined && row.holder !== null) {
      const stale = isStale(row.active_at, at);
      throw new Refusal(
        'already_claimed',
        `${holderText(row, stale)} Only the holder of the claim can finish it.`,
        `If you are the holder, send your claim_id. If not, ${stale ? 'call start_task with take_over: true first' : 'leave the task alone'}.`,
        id,
      );
    }
    return claim;
  }

  /**
   * The work on a task is finished (SPEC.md, R-025). With an open pull request, the task waits for
   * its merge. `before` is what `prepareFinish` saw before Docket asked GitHub.
   */
  finishTask(
    input: ToolInput<'finish_task'>,
    key: AgentKey,
    before: string,
    reads?: Reads,
  ): { claim: number | undefined; category: Category; waits: boolean; open: number[] } {
    return this.change((at) => {
      const { task: id, note, pull_requests: named } = input;
      const claim = this.checkFinish(input, key, at);
      const number = claim?.number ?? null;
      if (this.finishMark(id) !== before) {
        throw new Refusal(
          'github_unavailable',
          `${id} changed while Docket read GitHub.`,
          'Call get_task to see the change. If the work is still finished, try again.',
          id,
          claim?.number,
        );
      }
      const doer: Doer = { kind: 'agent', key };
      const addresses = named ?? this.listLinked(id).map(({ address }) => address);
      this.checkRead(id, addresses, reads);
      const inState = (...states: PullState[]): string[] =>
        addresses.filter((address) => {
          const read = reads?.pulls.get(address.toLowerCase());
          return read !== undefined && states.includes(read.state);
        });
      const closed = inState('closed');
      if (closed.length > 0) {
        throw new Refusal(
          'not_ready_to_finish',
          `${closed.map(pullName).join(', ')} was closed without a merge.`,
          'Remove it from the pull requests of the task, or open it again. Then call finish_task.',
          id,
          claim?.number,
        );
      }
      if (named !== undefined) {
        this.linkPulls(id, named, reads, doer, number, at);
      }
      if (note !== undefined) {
        this.addNote({ task: id, number }, 'finish', note, key, at);
      }
      const row = this.findRow(id);
      const waits = inState('open', 'draft').length > 0;
      const category: Category = waits ? 'active' : 'completed';
      if (row.category === category) {
        this.recordMove(id, category, doer, number, at, { waits });
      } else {
        this.move(id, category, doer, number, at, { waits });
      }
      if (waits) {
        this.db
          .prepare(
            'UPDATE tasks SET waits = (SELECT max(row) FROM moves WHERE task = tasks.id) WHERE id = ?',
          )
          .run(id);
      }
      this.endClaim(id, 'finished', at);
      const open = (JSON.parse(row.checklist) as ChecklistItem[])
        .filter(({ done }) => !done)
        .map((item) => item.id);
      return { claim: claim?.number, category, waits, open };
    });
  }
}
