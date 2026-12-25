// Each change of a task goes through these rules, from MCP and from the web API (SPEC.md, C-004).
import {
  PRIORITIES,
  type Actor,
  type Cancellation,
  type Category,
  type Handover,
  type Home,
  type Notification,
  type OwnerAction,
  type OwnerForm,
  type OwnerReply,
  type Priority,
  type Project,
  type ProjectPage,
  type Review,
  type Submission,
  type Task,
  type TaskRow,
  type ToolInput,
} from '../shared/schemas.ts';
import { hashSecret, newSecret, type AgentKey } from './access.ts';
import type { Clock } from './clock.ts';
import type { Db } from './database.ts';
import { Refusal } from './errors.ts';
import {
  categoryName,
  minutesBetween,
  ownerActions,
  ownerForms,
  toActivity,
  toSteps,
  type Move,
  type StoredNote,
  type StoredQuestion,
} from './view.ts';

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
  priority: Priority;
  due: string | null;
  since: string;
  failed_reviews: number;
  created_at: string;
  holder: string | null;
  holder_claim: number | null;
  active_at: string | null;
  /** The number of the open question. */
  question: number | null;
};

interface Claim {
  task: string;
  number: number;
  category: Category;
}

const TASKS = `
  SELECT tasks.id, tasks.project, projects.name AS project_name, title, description, category,
    priority, due, since, failed_reviews, tasks.created_at, tasks.actor, creator.name AS key_name, holders.name AS holder,
    claims.number AS holder_claim, claims.active_at, questions.number AS question
  FROM tasks
  JOIN projects ON projects.key = tasks.project
  LEFT JOIN keys AS creator ON creator.number = tasks.key
  LEFT JOIN claims ON claims.task = tasks.id AND claims.ended_at IS NULL
  LEFT JOIN keys AS holders ON holders.number = claims.key
  LEFT JOIN questions ON questions.task = tasks.id AND questions.ended_at IS NULL`;

// The order of work (SPEC.md, R-011).
const WORK_ORDER = `CASE priority ${PRIORITIES.map((name, rank) => `WHEN '${name}' THEN ${rank}`).join(' ')} END,
  due IS NULL, due, tasks.created_at, tasks.row`;
const STALE_AFTER = 2 * 60 * 60 * 1000;
const STALE_LIST = 10;
const FAILED_REVIEWS = 3;
const CANCELLED_LIST = 7 * 24 * 60 * 60 * 1000;
const THIRD_REVIEW = 'Three reviews in a row requested changes. How should the work go on?';

/** A claim that a task has now. */
export interface NewClaim {
  task: Task;
  claimId: string;
  claim: number;
}

function agentActor(name: string, claim: number | null = null): Actor {
  return { kind: 'agent', name, ...(claim === null ? {} : { claim }) };
}

function toActor(row: ActorColumns): Actor {
  return row.actor === 'agent' ? agentActor(row.key_name ?? '', row.claim) : { kind: row.actor };
}

function isStale({ active_at }: TaskColumns, now: string): boolean {
  return active_at !== null && Date.parse(now) - Date.parse(active_at) >= STALE_AFTER;
}

function holderText({ id, holder }: TaskColumns, stale: boolean): string {
  const silent = stale ? ', but was silent for two hours or more' : '';
  return `${holder ?? 'An agent'} works on ${id}${silent}.`;
}

function toRow(row: TaskColumns, now: string): TaskRow {
  return {
    id: row.id,
    title: row.title,
    category: row.category,
    priority: row.priority,
    due: row.due,
    created_by: toActor({ ...row, claim: null }),
    holder: row.holder === null ? null : agentActor(row.holder, row.holder_claim),
    needs_you: row.question !== null,
    stale: isStale(row, now),
    since: row.since,
    minutes: minutesBetween(row.since, now),
  };
}

type EndReason = 'released' | 'taken_over' | 'moved' | 'asked' | 'failed_reviews';

/** The last thing that the owner said: an answer or a send-back comment. */
function lastReply(questions: StoredQuestion[], moves: Move[]): OwnerReply | null {
  const answered = questions.findLast((question) => question.answer !== null);
  const sentBack = moves.findLast(
    (move, index) => move.to === 'ready' && moves[index - 1]?.to === 'done',
  );
  if (sentBack !== undefined && (answered?.last_move ?? 0) < sentBack.row) {
    return { kind: 'send_back', text: sentBack.note, at: sentBack.at };
  }
  return answered === undefined
    ? null
    : {
        kind: 'answer',
        question: answered.text,
        text: answered.answer ?? '',
        at: answered.ended_at ?? '',
      };
}

function lastCancellation(category: Category, moves: Move[]): Cancellation | null {
  const last = moves.at(-1);
  return category === 'cancelled' && last !== undefined
    ? { by: last.by, at: last.at, reason: last.note }
    : null;
}

export class Rules {
  constructor(
    private readonly db: Db,
    private readonly now: Clock,
    /** Runs after each change that is stored. */
    private readonly onChange: () => void,
  ) {}

  /** Runs a change completely or not at all. */
  private change<Result>(work: (at: string) => Result): Result {
    const before = this.countChanges();
    const result = this.db.transaction(() => work(this.now().toISOString())).immediate();
    if (this.countChanges() !== before) {
      this.onChange();
    }
    return result;
  }

  private countChanges(): number | undefined {
    return this.db.prepare<[], number>('SELECT total_changes()').pluck().get();
  }

  // Projects

  createProject(name: string, key: string): void {
    this.change((at) => {
      const { changes } = this.db
        .prepare(
          'INSERT INTO projects (key, name, created_at) VALUES (?, ?, ?) ON CONFLICT DO NOTHING',
        )
        .run(key, name, at);
      if (changes === 0) {
        throw new Refusal('conflict', `The key ${key} is used already.`, 'Use another key.');
      }
    });
  }

  listProjects(): Project[] {
    return this.db
      .prepare<[], Project>(
        `SELECT key, name,
           (SELECT count(*) FROM tasks
            WHERE project = projects.key AND category NOT IN ('completed', 'cancelled')
           ) AS open_tasks
         FROM projects ORDER BY name COLLATE NOCASE, key`,
      )
      .all();
  }

  getProject(key: string): ProjectPage {
    const { name } = this.findProject(key);
    const tasks = this.db
      .prepare<[string], TaskColumns>(`${TASKS} WHERE tasks.project = ? ORDER BY tasks.row DESC`)
      .all(key);
    const now = this.now().toISOString();
    return { key, name, tasks: tasks.map((task) => toRow(task, now)) };
  }

  private findProject(key: string): { name: string } {
    const project = this.db
      .prepare<[string], { name: string }>('SELECT name FROM projects WHERE key = ?')
      .get(key);
    if (project === undefined) {
      const keys = this.db.prepare<[], string>('SELECT key FROM projects ORDER BY key LIMIT 50');
      const known = keys.pluck().all().join(', ');
      throw new Refusal(
        'not_found',
        `There is no project ${key}.`,
        known === '' ? 'Ask the owner to create a project.' : `Use one of these keys: ${known}.`,
      );
    }
    return project;
  }

  // Tasks

  /** A task of the owner may be started at once. A task of an agent waits in Backlog. */
  createTasks(input: ToolInput<'create_tasks'>, doer: Doer): { id: string; category: Category }[] {
    const category = doer.kind === 'owner' ? 'ready' : 'backlog';
    return this.change((at) =>
      input.tasks.map((task) => {
        this.findProject(task.project);
        const number = this.db
          .prepare<[string], number>(
            'UPDATE projects SET last_number = last_number + 1 WHERE key = ? RETURNING last_number',
          )
          .pluck()
          .get(task.project);
        const id = `${task.project}-${number ?? 0}`;
        this.db
          .prepare(
            `INSERT INTO tasks
               (id, project, title, description, category, priority, due, since, created_at,
                actor, key)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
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
          );
        this.recordMove(id, category, doer, null, at);
        return { id, category };
      }),
    );
  }

  private findRow(id: string): TaskColumns {
    const row = this.db.prepare<[string], TaskColumns>(`${TASKS} WHERE tasks.id = ?`).get(id);
    if (row === undefined) {
      throw new Refusal(
        'not_found',
        `There is no task ${id}.`,
        'Check the ID. Call next_task to get a task to work on.',
        id,
      );
    }
    return row;
  }

  getTask(id: string): Task {
    const row = this.findRow(id);
    const submissions = this.db
      .prepare<[string], Omit<Submission, 'by'> & { key_name: string; claim: number }>(
        `SELECT submissions.number, revision, note, at, claim, keys.name AS key_name
         FROM submissions JOIN keys ON keys.number = submissions.key
         WHERE task = ? ORDER BY submissions.number`,
      )
      .all(id)
      .map(({ key_name, claim, ...rest }) => ({ ...rest, by: agentActor(key_name, claim) }));
    const reviews = this.db
      .prepare<[string], Omit<Review, 'by' | 'findings'> & { findings: string; key_name: string }>(
        `SELECT submission, reviewer, outcome, findings, at, keys.name AS key_name
         FROM reviews JOIN keys ON keys.number = reviews.key
         WHERE task = ? ORDER BY submission`,
      )
      .all(id)
      .map(({ key_name, findings, ...rest }) => ({
        ...rest,
        findings: JSON.parse(findings) as string[],
        by: agentActor(key_name),
      }));
    const handovers = this.db
      .prepare<
        [string],
        Omit<Handover, 'by' | 'review'> & { submission: number; key_name: string; claim: number }
      >(
        `SELECT submission, summary, how_to_check, revision, handovers.at, handovers.claim,
           keys.name AS key_name
         FROM handovers
         JOIN submissions ON submissions.task = handovers.task AND submissions.number = submission
         JOIN keys ON keys.number = handovers.key
         WHERE handovers.task = ? ORDER BY submission`,
      )
      .all(id)
      .flatMap(({ submission, key_name, claim, ...rest }): Handover[] => {
        const review = reviews.find((entry) => entry.submission === submission);
        return review === undefined ? [] : [{ ...rest, review, by: agentActor(key_name, claim) }];
      });
    const moves = this.db
      .prepare<
        [string],
        ActorColumns & {
          row: number;
          category: Category;
          at: string;
          note: string;
          submission: number | null;
        }
      >(
        `SELECT row, category, actor, at, claim, note, submission, keys.name AS key_name
         FROM moves LEFT JOIN keys ON keys.number = moves.key WHERE task = ? ORDER BY row`,
      )
      .all(id)
      .map((move): Move => ({
        row: move.row,
        to: move.category,
        by: toActor(move),
        at: move.at,
        note: move.note,
        submission: move.submission,
      }));
    const notes = this.db
      .prepare<[string], Omit<StoredNote, 'by'> & { key_name: string; claim: number }>(
        `SELECT kind, text, at, claim, keys.name AS key_name
         FROM notes JOIN keys ON keys.number = notes.key WHERE task = ? ORDER BY row`,
      )
      .all(id)
      .map(({ key_name, claim, ...rest }) => ({ ...rest, by: agentActor(key_name, claim) }));
    const questions = this.listQuestions(id);
    const open = questions.find((question) => question.ended_at === null);
    const now = this.now().toISOString();
    const history = { moves, notes, submissions, reviews, handovers, questions };
    return {
      ...toRow(row, now),
      project: { key: row.project, name: row.project_name },
      description: row.description,
      created_at: row.created_at,
      submissions,
      reviews,
      notes: notes.map(({ by, at, text }) => ({ by, at, text })).reverse(),
      handover: handovers.at(-1) ?? null,
      question:
        open === undefined
          ? null
          : {
              number: open.number,
              by: open.by,
              at: open.at,
              text: open.text,
              options: open.options,
              findings: open.by.kind === 'system' ? (reviews.at(-1)?.findings ?? []) : [],
              notification: open.notification,
            },
      owner_reply: lastReply(questions, moves),
      cancellation: lastCancellation(row.category, moves),
      actions: ownerActions(row.category),
      forms: ownerForms(row.category),
      steps: toSteps(history, row.category, now),
      activity: toActivity(history),
    };
  }

  private listQuestions(id: string): (StoredQuestion & { notification: Notification })[] {
    return this.db
      .prepare<
        [string],
        ActorColumns &
          Omit<StoredQuestion, 'by' | 'options'> & { options: string; notification: Notification }
      >(
        `SELECT questions.number, text, options, actor, claim, at, ended_at, answer, last_move,
           notification,
           keys.name AS key_name
         FROM questions LEFT JOIN keys ON keys.number = questions.key
         WHERE task = ? ORDER BY questions.number`,
      )
      .all(id)
      .map((question) => ({
        number: question.number,
        by: toActor(question),
        at: question.at,
        text: question.text,
        options: JSON.parse(question.options) as string[],
        ended_at: question.ended_at,
        answer: question.answer,
        last_move: question.last_move,
        notification: question.notification,
      }));
  }

  getHome(): Home {
    const now = this.now();
    const all = this.db
      .prepare<[string], TaskColumns>(
        `${TASKS} WHERE category IN ('done', 'active', 'review') OR questions.number IS NOT NULL
           OR (category = 'cancelled' AND since > ?)
         ORDER BY since, tasks.row`,
      )
      .all(new Date(now.getTime() - CANCELLED_LIST).toISOString());
    const tasks = (belongs: (row: TaskColumns) => boolean): Task[] =>
      all.filter(belongs).map((row) => this.getTask(row.id));
    const questions = tasks((row) => row.question !== null);
    const done = tasks((row) => row.category === 'done');
    return {
      waiting: questions.length + done.length,
      questions,
      done,
      working: all
        .filter((row) => row.category === 'active' || row.category === 'review')
        .map((row) => toRow(row, now.toISOString())),
      cancelled: tasks((row) => row.category === 'cancelled')
        .filter((task) => task.cancellation?.by.kind === 'agent')
        .reverse(),
    };
  }

  /** A task is not a returned one any more when it moves. */
  private move(
    id: string,
    to: Category,
    doer: Doer,
    claim: number | null,
    at: string,
    more: { note?: string | undefined; submission?: number } = {},
  ): void {
    this.db
      .prepare('UPDATE tasks SET category = ?, since = ?, returned = 0 WHERE id = ?')
      .run(to, at, id);
    this.recordMove(id, to, doer, claim, at, more);
  }

  private recordMove(
    id: string,
    to: Category,
    doer: Doer,
    claim: number | null,
    at: string,
    { note = '', submission }: { note?: string | undefined; submission?: number } = {},
  ): void {
    this.db
      .prepare(
        `INSERT INTO moves (task, category, actor, key, claim, at, note, submission)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        to,
        doer.kind,
        doer.kind === 'agent' ? doer.key.number : null,
        claim,
        at,
        note,
        submission ?? null,
      );
  }

  /** `next_task` returns this task before each one that the owner did not return. */
  private markReturned(id: string): void {
    this.db.prepare('UPDATE tasks SET returned = 1 WHERE id = ?').run(id);
  }

  private countFailedReviews(id: string, count: number): void {
    this.db.prepare('UPDATE tasks SET failed_reviews = ? WHERE id = ?').run(count, id);
  }

  // The owner's moves

  release(id: string): void {
    this.act(id, 'release', 'ready');
  }

  complete(id: string): void {
    this.act(id, 'complete', 'completed');
  }

  reopen(id: string): void {
    this.act(id, 'reopen', 'ready');
  }

  cancel(id: string, reason?: string): void {
    this.act(id, 'cancel', 'cancelled', reason);
  }

  sendBack(id: string, comment: string): void {
    this.act(id, 'send_back', 'ready', comment);
  }

  private act(id: string, action: OwnerAction | OwnerForm, to: Category, note?: string): void {
    this.change((at) => {
      const { category } = this.findRow(id);
      const allowed: string[] = [...ownerActions(category), ...ownerForms(category)];
      if (!allowed.includes(action)) {
        const problem = `${id} is in ${categoryName(category)}, so this is not possible.`;
        throw new Refusal('conflict', problem, 'Load the task again.', id);
      }
      this.move(id, to, { kind: 'owner' }, null, at, { note });
      this.endClaim(id, 'moved', at);
      this.endQuestion(id, null, at);
      this.countFailedReviews(id, 0);
      if (action === 'send_back') {
        this.markReturned(id);
      }
    });
  }

  // Questions to the owner

  private endQuestion(id: string, answer: string | null, at: string): void {
    this.db
      .prepare(
        `UPDATE questions SET ended_at = ?, answer = ?,
           last_move = (SELECT max(row) FROM moves WHERE moves.task = questions.task)
         WHERE task = ? AND ended_at IS NULL`,
      )
      .run(at, answer, id);
  }

  private addQuestion(
    id: string,
    text: string,
    options: string[],
    doer: Doer,
    claim: number | null,
    at: string,
  ): void {
    this.db
      .prepare(
        `INSERT INTO questions (task, number, text, options, actor, key, claim, at)
         VALUES (?, (SELECT count(*) + 1 FROM questions WHERE task = ?), ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        id,
        text,
        JSON.stringify(options),
        doer.kind,
        doer.kind === 'agent' ? doer.key.number : null,
        claim,
        at,
      );
  }

  /** The number makes sure that the owner answers the question that they read. */
  answer(id: string, question: number, text: string): void {
    this.change((at) => {
      if (this.findRow(id).question !== question) {
        throw new Refusal('conflict', 'This question is not open any more.', 'Load it again.', id);
      }
      this.endQuestion(id, text, at);
      this.countFailedReviews(id, 0);
      this.markReturned(id);
    });
  }

  askOwner(input: ToolInput<'ask_owner'>, key: AgentKey): Claim {
    return this.change((at) => {
      const claim = this.findClaim(input.claim_id, key);
      const doer: Doer = { kind: 'agent', key };
      this.addQuestion(claim.task, input.question, input.options ?? [], doer, claim.number, at);
      this.move(claim.task, 'ready', doer, claim.number, at);
      this.endClaim(claim.task, 'asked', at);
      return claim;
    });
  }

  private refuseOpenQuestion({ id, question }: TaskColumns): void {
    if (question !== null) {
      throw new Refusal(
        'not_allowed',
        `${id} waits for an answer of the owner, so only they can move it.`,
        'Call next_task for another task.',
        id,
      );
    }
  }

  /** An agent decides between Backlog and Ready only (SPEC.md, Table 2). */
  moveTask({ task, to }: ToolInput<'move_task'>, key: AgentKey): void {
    this.change((at) => {
      const row = this.findRow(task);
      const { category } = row;
      this.refuseOpenQuestion(row);
      if (category !== (to === 'ready' ? 'backlog' : 'ready')) {
        throw new Refusal(
          'not_allowed',
          `${task} is in ${categoryName(category)}, so you cannot move it to ${categoryName(to)}.`,
          'Call move_task only from Backlog to Ready or back.',
          task,
        );
      }
      this.move(task, to, { kind: 'agent', key }, null, at);
    });
  }

  /** Returns the number of the claim, when the agent held one. */
  cancelTask(input: ToolInput<'cancel_task'>, key: AgentKey): number | undefined {
    return this.change((at) => {
      const row = this.findRow(input.task);
      const { id, category, holder } = row;
      this.refuseOpenQuestion(row);
      if (!['backlog', 'ready', 'active', 'review'].includes(category)) {
        throw new Refusal(
          'not_allowed',
          `${id} is in ${categoryName(category)}, so you cannot cancel it.`,
          'Leave this decision to the owner.',
          id,
        );
      }
      const claim = input.claim_id === undefined ? undefined : this.findClaim(input.claim_id, key);
      if (claim !== undefined && claim.task !== id) {
        throw new Refusal(
          'claim_ended',
          `This claim_id belongs to ${claim.task}, not to ${id}.`,
          'Call cancel_task without a claim_id, or with the one of this task.',
          id,
        );
      }
      if (claim === undefined && holder !== null) {
        const stale = isStale(row, at);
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

  /** Claims the first startable task: the returned ones first, then in the order of work. */
  nextTask(key: AgentKey): NewClaim | undefined {
    return this.change((at) => {
      const id = this.db
        .prepare<[], string>(
          `SELECT id FROM tasks WHERE category = 'ready' AND NOT EXISTS (
             SELECT 1 FROM questions WHERE task = tasks.id AND ended_at IS NULL
           ) ORDER BY returned DESC, ${WORK_ORDER} LIMIT 1`,
        )
        .pluck()
        .get();
      return id === undefined ? undefined : this.claim(id, 'ready', key, at);
    });
  }

  /** The first stale tasks in the order of work, and how many there are. */
  listStale(): { tasks: TaskRow[]; total: number } {
    const now = this.now().toISOString();
    const stale = this.db
      .prepare<[], TaskColumns>(`${TASKS} WHERE claims.task IS NOT NULL ORDER BY ${WORK_ORDER}`)
      .all()
      .filter((row) => isStale(row, now));
    return {
      tasks: stale.slice(0, STALE_LIST).map((row) => toRow(row, now)),
      total: stale.length,
    };
  }

  /** Claims a Ready task, or continues the work of an agent that is silent. */
  startTask(input: ToolInput<'start_task'>, key: AgentKey): NewClaim {
    return this.change((at) => {
      const row = this.findRow(input.task);
      const { id, category, holder } = row;
      if (category !== 'ready' && category !== 'active' && category !== 'review') {
        throw new Refusal(
          'not_startable',
          `${id} is in ${categoryName(category)}, so nobody can start it.`,
          category === 'backlog'
            ? 'Call move_task to make it Ready, if it is clear what to do.'
            : 'Call next_task for another task.',
          id,
        );
      }
      if (row.question !== null) {
        throw new Refusal(
          'not_startable',
          `${id} waits for an answer of the owner, so nobody can start it.`,
          'Call next_task for another task.',
          id,
        );
      }
      if (holder !== null) {
        const stale = isStale(row, at);
        if (!stale || input.take_over !== true) {
          throw new Refusal(
            'already_claimed',
            holderText(row, stale),
            stale
              ? 'Call start_task with take_over: true to continue this work.'
              : 'Call next_task for another task.',
            id,
          );
        }
        this.endClaim(id, 'taken_over', at);
      }
      return this.claim(id, category, key, at);
    });
  }

  private claim(id: string, category: Category, key: AgentKey, at: string): NewClaim {
    const claimId = newSecret('clm_');
    const claim =
      this.db
        .prepare<[string, string, string, number, string, string], number>(
          `INSERT INTO claims (task, number, secret_hash, key, started_at, active_at)
           VALUES (?, (SELECT count(*) + 1 FROM claims WHERE task = ?), ?, ?, ?, ?)
           RETURNING number`,
        )
        .pluck()
        .get(id, id, hashSecret(claimId), key.number, at, at) ?? 0;
    if (category === 'ready') {
      this.move(id, 'active', { kind: 'agent', key }, claim, at);
    } else {
      // A takeover changes who works, not where the task is.
      this.recordMove(id, category, { kind: 'agent', key }, claim, at);
    }
    return { task: this.getTask(id), claimId, claim };
  }

  private endClaim(id: string, reason: EndReason, at: string): void {
    this.db
      .prepare('UPDATE claims SET ended_at = ?, end_reason = ? WHERE task = ? AND ended_at IS NULL')
      .run(at, reason, id);
  }

  /** Each activity keeps the claim of the task from being stale (SPEC.md, R-021). */
  private touch(id: string, at: string): void {
    this.db
      .prepare('UPDATE claims SET active_at = ? WHERE task = ? AND ended_at IS NULL')
      .run(at, id);
  }

  private addNote(
    claim: Claim,
    kind: StoredNote['kind'],
    text: string,
    key: AgentKey,
    at: string,
  ): void {
    this.db
      .prepare('INSERT INTO notes (task, kind, text, key, claim, at) VALUES (?, ?, ?, ?, ?, ?)')
      .run(claim.task, kind, text, key.number, claim.number, at);
  }

  logProgress(input: ToolInput<'log_progress'>, key: AgentKey): Claim {
    return this.change((at) => {
      const claim = this.findClaim(input.claim_id, key);
      if (input.note !== undefined) {
        this.addNote(claim, 'progress', input.note, key, at);
      }
      this.touch(claim.task, at);
      return claim;
    });
  }

  releaseTask(input: ToolInput<'release_task'>, key: AgentKey): Claim {
    return this.change((at) => {
      const claim = this.findClaim(input.claim_id, key);
      this.addNote(claim, 'release', input.note, key, at);
      this.move(claim.task, 'ready', { kind: 'agent', key }, claim.number, at);
      this.endClaim(claim.task, 'released', at);
      return claim;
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
      case 'asked':
        return `You asked the owner about ${claim.task}, so your claim has ended.`;
      case 'failed_reviews':
        return `Three reviews in a row requested changes on ${claim.task}, so your claim has ended.`;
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
        'Use the claim_id that next_task or start_task gave you, or call next_task for a new task.',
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

  submitForReview(
    input: ToolInput<'submit_for_review'>,
    key: AgentKey,
  ): { task: string; claim: number; submission: number } {
    return this.change((at) => {
      const claim = this.findClaim(input.claim_id, key);
      const submission =
        this.db
          .prepare<[string, string, string, string, number, number, string], number>(
            `INSERT INTO submissions (task, number, revision, note, key, claim, at)
             VALUES (?, (SELECT count(*) + 1 FROM submissions WHERE task = ?), ?, ?, ?, ?, ?)
             RETURNING number`,
          )
          .pluck()
          .get(
            claim.task,
            claim.task,
            input.revision,
            input.note ?? '',
            key.number,
            claim.number,
            at,
          ) ?? 0;
      if (claim.category !== 'review') {
        this.move(claim.task, 'review', { kind: 'agent', key }, claim.number, at);
      }
      this.touch(claim.task, at);
      return { task: claim.task, claim: claim.number, submission };
    });
  }

  /** The number of the last submission and the outcome of its review. */
  private lastSubmission(
    id: string,
  ): { number: number; outcome: Review['outcome'] | null } | undefined {
    return this.db
      .prepare<[string], { number: number; outcome: Review['outcome'] | null }>(
        `SELECT number, outcome FROM submissions
         LEFT JOIN reviews ON reviews.task = submissions.task AND submission = number
         WHERE submissions.task = ? ORDER BY number DESC LIMIT 1`,
      )
      .get(id);
  }

  recordReview(input: ToolInput<'record_review'>, key: AgentKey): Category {
    return this.change((at) => {
      const { category, failed_reviews } = this.findRow(input.task);
      const last = this.lastSubmission(input.task);
      if (category !== 'review' || last?.number !== input.submission || last.outcome !== null) {
        throw new Refusal(
          'submission_outdated',
          category !== 'review'
            ? `${input.task} is not in Review.`
            : last?.number === input.submission
              ? `Submission ${input.submission} has a review already.`
              : `The last submission of ${input.task} is ${last?.number ?? 0}, not ${input.submission}.`,
          'Call get_task to see the last submission. A new review needs a new submit_for_review by the holder of the task.',
          input.task,
        );
      }
      this.db
        .prepare(
          `INSERT INTO reviews (task, submission, reviewer, outcome, findings, key, at)
           VALUES (?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          input.task,
          input.submission,
          input.reviewer,
          input.outcome,
          JSON.stringify(input.findings ?? []),
          key.number,
          at,
        );
      this.touch(input.task, at);
      if (input.outcome === 'approve') {
        this.countFailedReviews(input.task, 0);
        return 'review';
      }
      this.countFailedReviews(input.task, failed_reviews + 1);
      const { submission } = input;
      if (failed_reviews + 1 < FAILED_REVIEWS) {
        this.move(input.task, 'active', { kind: 'system' }, null, at, { submission });
        return 'active';
      }
      this.move(input.task, 'ready', { kind: 'system' }, null, at, { submission });
      this.endClaim(input.task, 'failed_reviews', at);
      this.addQuestion(input.task, THIRD_REVIEW, [], { kind: 'system' }, null, at);
      return 'ready';
    });
  }

  finishTask(input: ToolInput<'finish_task'>, key: AgentKey): { task: string; claim: number } {
    return this.change((at) => {
      const claim = this.findClaim(input.claim_id, key);
      const last = this.lastSubmission(claim.task);
      const missing: string[] = [];
      let next = 'Attach an image of the change first. This version of Docket cannot store one.';
      if (input.ui_change) {
        missing.push('a UI change needs an image');
      }
      if (claim.category !== 'review' || last === undefined) {
        missing.unshift('the work is not submitted for review');
        next = 'Call submit_for_review, then let another agent review the work.';
      } else if (last.outcome !== 'approve') {
        missing.unshift(`submission ${last.number} has no approval`);
        next = 'Let another agent review the submission and call record_review.';
      }
      if (missing.length > 0) {
        throw new Refusal(
          'not_ready_to_finish',
          `${claim.task} is not ready: ${missing.join('; ')}.`,
          next,
          claim.task,
          claim.number,
        );
      }
      this.db
        .prepare(
          `INSERT INTO handovers (task, submission, summary, how_to_check, key, claim, at)
           VALUES (?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          claim.task,
          last?.number,
          input.summary,
          input.how_to_check,
          key.number,
          claim.number,
          at,
        );
      this.move(claim.task, 'done', { kind: 'agent', key }, claim.number, at);
      this.endClaim(claim.task, 'moved', at);
      return { task: claim.task, claim: claim.number };
    });
  }
}
