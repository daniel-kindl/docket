// Each change of a task goes through these rules, from MCP and from the web API (SPEC.md, C-004).
import type {
  Actor,
  Category,
  Handover,
  Home,
  OwnerAction,
  Project,
  ProjectPage,
  Review,
  Submission,
  Task,
  TaskRow,
  ToolInput,
} from '../shared/schemas.ts';
import { hashSecret, newSecret, type AgentKey } from './access.ts';
import type { Clock } from './clock.ts';
import type { Db } from './database.ts';
import { Refusal } from './errors.ts';
import {
  categoryName,
  minutesBetween,
  ownerActions,
  toActivity,
  toSteps,
  type Move,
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
  since: string;
  created_at: string;
  holder: string | null;
  holder_claim: number | null;
};

interface Claim {
  task: string;
  number: number;
  category: Category;
}

const TASKS = `
  SELECT tasks.id, tasks.project, projects.name AS project_name, title, description, category,
    since, tasks.created_at, actor, creator.name AS key_name, holders.name AS holder,
    claims.number AS holder_claim
  FROM tasks
  JOIN projects ON projects.key = tasks.project
  LEFT JOIN keys AS creator ON creator.number = tasks.key
  LEFT JOIN claims ON claims.task = tasks.id AND claims.ended_at IS NULL
  LEFT JOIN keys AS holders ON holders.number = claims.key`;

function agentActor(name: string, claim: number | null = null): Actor {
  return { kind: 'agent', name, ...(claim === null ? {} : { claim }) };
}

function toActor(row: ActorColumns): Actor {
  return row.actor === 'agent' ? agentActor(row.key_name ?? '', row.claim) : { kind: row.actor };
}

function toRow(row: TaskColumns, now: string): TaskRow {
  return {
    id: row.id,
    title: row.title,
    category: row.category,
    created_by: toActor({ ...row, claim: null }),
    holder: row.holder === null ? null : agentActor(row.holder, row.holder_claim),
    since: row.since,
    minutes: minutesBetween(row.since, now),
  };
}

export class Rules {
  constructor(
    private readonly db: Db,
    private readonly now: Clock,
  ) {}

  /** Runs a change completely or not at all. */
  private change<Result>(work: (at: string) => Result): Result {
    return this.db.transaction(() => work(this.now().toISOString())).immediate();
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

  /** A task of the owner may be started at once. A task of an agent waits for the owner. */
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
               (id, project, title, description, category, since, created_at, actor, key)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          )
          .run(
            id,
            task.project,
            task.title,
            task.description ?? '',
            category,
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
    const stored = this.db
      .prepare<
        [string],
        Omit<Handover, 'by' | 'revision' | 'review'> & { key_name: string; claim: number }
      >(
        `SELECT summary, how_to_check, at, claim, keys.name AS key_name
         FROM handovers JOIN keys ON keys.number = handovers.key WHERE task = ?`,
      )
      .get(id);
    const [revision, review] = [submissions.at(-1)?.revision, reviews.at(-1)];
    const handover =
      stored === undefined || revision === undefined || review === undefined
        ? null
        : {
            summary: stored.summary,
            how_to_check: stored.how_to_check,
            revision,
            review,
            by: agentActor(stored.key_name, stored.claim),
            at: stored.at,
          };
    const moves = this.db
      .prepare<[string], ActorColumns & { category: Category; at: string }>(
        `SELECT category, actor, at, claim, keys.name AS key_name
         FROM moves LEFT JOIN keys ON keys.number = moves.key WHERE task = ? ORDER BY row`,
      )
      .all(id)
      .map((move): Move => ({ to: move.category, by: toActor(move), at: move.at }));
    const now = this.now().toISOString();
    const history = { moves, submissions, reviews, handover };
    return {
      ...toRow(row, now),
      project: { key: row.project, name: row.project_name },
      description: row.description,
      created_at: row.created_at,
      submissions,
      reviews,
      handover,
      actions: ownerActions(row.category),
      steps: toSteps(history, row.category, now),
      activity: toActivity(history),
    };
  }

  getHome(): Home {
    const rows = this.db.prepare<[], TaskColumns>(
      `${TASKS} WHERE category IN ('done', 'active', 'review') ORDER BY since, tasks.row`,
    );
    const all = rows.all();
    const now = this.now().toISOString();
    const done = all.filter((row) => row.category === 'done').map((row) => this.getTask(row.id));
    return {
      waiting: done.length,
      done,
      working: all.filter((row) => row.category !== 'done').map((row) => toRow(row, now)),
    };
  }

  private move(
    id: string,
    to: Category,
    doer: Doer,
    claim: number | null,
    at: string,
    keepClaim = false,
  ): void {
    this.db.prepare('UPDATE tasks SET category = ?, since = ? WHERE id = ?').run(to, at, id);
    this.recordMove(id, to, doer, claim, at);
    if (!keepClaim) {
      this.db
        .prepare('UPDATE claims SET ended_at = ? WHERE task = ? AND ended_at IS NULL')
        .run(at, id);
    }
  }

  private recordMove(id: string, to: Category, doer: Doer, claim: number | null, at: string): void {
    this.db
      .prepare(
        'INSERT INTO moves (task, category, actor, key, claim, at) VALUES (?, ?, ?, ?, ?, ?)',
      )
      .run(id, to, doer.kind, doer.kind === 'agent' ? doer.key.number : null, claim, at);
  }

  // The owner's moves

  release(id: string): void {
    this.act(id, 'release', 'ready');
  }

  complete(id: string): void {
    this.act(id, 'complete', 'completed');
  }

  private act(id: string, action: OwnerAction, to: Category): void {
    this.change((at) => {
      const { category } = this.findRow(id);
      if (!ownerActions(category).includes(action)) {
        const problem = `${id} is in ${categoryName(category)}, so this is not possible.`;
        throw new Refusal('conflict', problem, 'Load the task again.', id);
      }
      this.move(id, to, { kind: 'owner' }, null, at);
    });
  }

  // The work of an agent

  /** Claims the oldest Ready task. The transaction gives each task to one agent only. */
  nextTask(key: AgentKey): { task: Task; claimId: string; claim: number } | undefined {
    return this.change((at) => {
      const id = this.db
        .prepare<[], string>(
          `SELECT id FROM tasks WHERE category = 'ready' ORDER BY created_at, row LIMIT 1`,
        )
        .pluck()
        .get();
      if (id === undefined) {
        return undefined;
      }
      const claimId = newSecret('clm_');
      const claim =
        this.db
          .prepare<[string, string, string, number, string], number>(
            `INSERT INTO claims (task, number, secret_hash, key, started_at)
             VALUES (?, (SELECT count(*) + 1 FROM claims WHERE task = ?), ?, ?, ?)
             RETURNING number`,
          )
          .pluck()
          .get(id, id, hashSecret(claimId), key.number, at) ?? 0;
      this.move(id, 'active', { kind: 'agent', key }, claim, at, true);
      return { task: this.getTask(id), claimId, claim };
    });
  }

  /** A claim belongs to one key, so another key cannot use it, also when it knows the secret. */
  private findClaim(claimId: string, key: AgentKey): Claim {
    const claim = this.db
      .prepare<[string, number], Claim & { ended_at: string | null }>(
        `SELECT claims.task, claims.number, claims.ended_at, tasks.category
         FROM claims JOIN tasks ON tasks.id = claims.task
         WHERE secret_hash = ? AND claims.key = ?`,
      )
      .get(hashSecret(claimId), key.number);
    if (claim === undefined) {
      throw new Refusal(
        'claim_ended',
        'This claim_id does not exist.',
        'Use the claim_id that next_task gave you, or call next_task for a new task.',
      );
    }
    if (claim.ended_at !== null) {
      throw new Refusal(
        'claim_ended',
        `Your claim on ${claim.task} has ended. The task is now in ${categoryName(claim.category)}.`,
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
        this.move(claim.task, 'review', { kind: 'agent', key }, claim.number, at, true);
      }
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
      const { category } = this.findRow(input.task);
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
      if (input.outcome === 'approve') {
        return 'review';
      }
      this.move(input.task, 'active', { kind: 'system' }, null, at, true);
      return 'active';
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
          `INSERT INTO handovers (task, summary, how_to_check, key, claim, at)
           VALUES (?, ?, ?, ?, ?, ?)`,
        )
        .run(claim.task, input.summary, input.how_to_check, key.number, claim.number, at);
      this.move(claim.task, 'done', { kind: 'agent', key }, claim.number, at);
      return { task: claim.task, claim: claim.number };
    });
  }
}
