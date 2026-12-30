// The milestones of the projects, a part of the rules (SPEC.md, R-038).
import type {
  Actor,
  Horizon,
  ListedMilestone,
  MilestoneState,
  Period,
  ProjectMilestone,
  Roadmap,
  RoadmapMilestone,
  TaskMilestone,
  ToolInput,
} from '../shared/schemas.ts';
import type { Db } from './database.ts';
import { Refusal } from './errors.ts';
import type { Condition } from './find.ts';
import type { Change } from './projects.ts';
import type { Doer } from './rules.ts';
import { toActor } from './view.ts';

/** The open ones first, by target date, then Now, Next and Later. */
const TIME_KEYS = [
  'milestones.target IS NULL',
  'milestones.target',
  `CASE milestones.horizon WHEN 'now' THEN 0 WHEN 'next' THEN 1 ELSE 2 END`,
  'milestones.number',
];
export const MILESTONE_KEYS = [`milestones.state = 'reached'`, ...TIME_KEYS];
export const MILESTONE_ORDER = MILESTONE_KEYS.join(', ');

const QUARTER_ENDS = ['03-31', '06-30', '09-30', '12-31'];
const FIRST_QUARTER = 1 * 4;
const LAST_QUARTER = 9999 * 4 + 3;

/** What the headline of the roadmap names. */
export function nextOf(
  milestones: Pick<TaskMilestone, 'name' | 'state' | 'target'>[],
  today: string,
): Roadmap['next'] {
  const dated = milestones.flatMap(({ name, state, target }) =>
    state === 'open' && target !== null ? [{ name, target }] : [],
  );
  const earliest = dated.map(({ target }) => target).sort()[0];
  if (earliest === undefined) {
    return null;
  }
  const names = dated.flatMap(({ name, target }) => (target === earliest ? [name] : []));
  return {
    days: Math.round((Date.parse(earliest) - Date.parse(today)) / 86_400_000),
    total: names.length,
    names: names.slice(0, 2),
  };
}

/**
 * Whole quarters around these days, with room to drag a milestone to an earlier or a later one.
 * The years stay those that a date can have.
 */
export function rangeOf(days: string[]): Period {
  const quarters = days.map(
    (day) => Number(day.slice(0, 4)) * 4 + Math.floor((Number(day.slice(5, 7)) - 1) / 3),
  );
  const first = Math.max(Math.min(...quarters) - 1, FIRST_QUARTER);
  const last = Math.min(Math.max(...quarters) + 3, LAST_QUARTER);
  const year = (quarter: number): string => String(Math.floor(quarter / 4)).padStart(4, '0');
  const month = String((first % 4) * 3 + 1).padStart(2, '0');
  return {
    from: `${year(first)}-${month}-01`,
    to: `${year(last)}-${QUARTER_ENDS[last % 4] ?? ''}`,
  };
}

interface Stored {
  milestone: number;
  project: string;
  name: string;
  description: string;
  state: MilestoneState;
  target: string | null;
  horizon: Horizon | null;
  actor: Actor['kind'];
  key_name: string | null;
  completed: number;
  total: number;
}

/** What a new milestone or an edit has. A field that is absent stays as it is. */
export interface MilestoneEdit {
  name?: string | undefined;
  description?: string | null | undefined;
  state?: MilestoneState | undefined;
  target?: string | null | undefined;
  horizon?: Horizon | null | undefined;
}

/** A milestone as a day of the calendar needs it. */
export interface TargetRow {
  milestone: number;
  project: string;
  name: string;
  state: MilestoneState;
  target: string;
}

/** With its text, as `list_projects` gives it. */
export type DescribedMilestone = ListedMilestone & { description: string };

function toListed(stored: Stored): ListedMilestone {
  const { project, milestone, name, state, target, horizon, completed, total } = stored;
  return {
    project,
    milestone,
    name,
    state,
    target,
    horizon,
    progress: { completed, total },
    created_by: toActor(stored),
  };
}

/** The name of a milestone, and what it has of a target date and a horizon. */
interface When {
  name: string;
  target: string | null;
  horizon: 'now' | 'next' | 'later' | null;
}

export class Milestones {
  /** How often the date or the horizon of a milestone changed since the start. */
  private readonly turns = new Map<number, number>();

  constructor(
    private readonly db: Db,
    private readonly change: Change,
    /** Refuses a project that does not exist. */
    private readonly checkProject: (key: string) => unknown,
  ) {}

  /** One query for all of them, with their progress, which can count only some tasks. */
  private select(
    column: 'project' | 'number',
    values: (string | number)[],
    { order = MILESTONE_ORDER, counted }: { order?: string; counted?: Condition } = {},
  ): Stored[] {
    // The plain table, when all count: SQLite then reads only the tasks of these milestones.
    const tasks =
      counted === undefined
        ? 'tasks'
        : `(SELECT row, milestone, category FROM tasks WHERE ${counted.where}) AS tasks`;
    return this.db
      .prepare<(string | number)[], Stored>(
        `SELECT milestones.number AS milestone, milestones.project, milestones.name,
           milestones.description, milestones.state, milestones.target, milestones.horizon,
           milestones.actor, keys.name AS key_name,
           count(tasks.row) FILTER (WHERE tasks.category = 'completed') AS completed,
           count(tasks.row) FILTER (WHERE tasks.category <> 'cancelled') AS total
         FROM milestones LEFT JOIN keys ON keys.number = milestones.actor_key
         LEFT JOIN ${tasks} ON tasks.milestone = milestones.number
         WHERE milestones.${column} IN (SELECT value FROM json_each(?))
         GROUP BY milestones.number ORDER BY ${order}`,
      )
      .all(...(counted?.values ?? []), JSON.stringify(values));
  }

  /** What a roadmap shows of these projects. `counted` selects the tasks of the progress. */
  roadmap(projects: string[], counted?: Condition): (RoadmapMilestone & { project: string })[] {
    const options = { order: TIME_KEYS.join(', '), ...(counted === undefined ? {} : { counted }) };
    return this.select('project', projects, options).map((stored) => {
      const { created_by: _, ...listed } = toListed(stored);
      return { ...listed, actions: ['move'] };
    });
  }

  /** The milestones of these projects with a target date in these days. */
  targets(projects: string[], { from, to }: Period): TargetRow[] {
    return this.db
      .prepare<[string, string, string], TargetRow>(
        `SELECT number AS milestone, project, name, state, target FROM milestones
         WHERE project IN (SELECT value FROM json_each(?)) AND target >= ? AND target <= ?
         ORDER BY target, number`,
      )
      .all(JSON.stringify(projects), from, to);
  }

  /** The project. In the calendar, a milestone whose target is gone has no entry to move. */
  requireTarget(number: number): string {
    const { project } = this.find(number);
    if (this.whenOf(number)?.target === null) {
      const problem = `Milestone ${number} has no target date any more.`;
      throw new Refusal('not_allowed', problem, 'Load the page again.');
    }
    return project;
  }

  /** The date or the horizon now, and the number of its last change. */
  whenOf(number: number): (When & { turn: number }) | undefined {
    const when = this.db
      .prepare<[number], When>('SELECT name, target, horizon FROM milestones WHERE number = ?')
      .get(number);
    return when === undefined ? undefined : { ...when, turn: this.turns.get(number) ?? 0 };
  }

  /** Of these projects, in the order of the lists. */
  list(projects: string[]): DescribedMilestone[] {
    const all = this.select('project', projects).map((stored) => ({
      ...toListed(stored),
      description: stored.description,
    }));
    return projects.flatMap((key) => all.filter(({ project }) => project === key));
  }

  /** Of these numbers, in their order. */
  rows(numbers: number[]): ListedMilestone[] {
    const rows = new Map(
      this.select('number', numbers).map((stored) => [stored.milestone, toListed(stored)]),
    );
    return numbers.flatMap((number) => rows.get(number) ?? []);
  }

  /** What the page of a project shows. */
  page(project: string): ProjectMilestone[] {
    return this.select('project', [project]).map((stored) => ({
      ...toListed(stored),
      description: stored.description,
      actions: ['delete'],
    }));
  }

  /** All that a task of this project can have. */
  choices(project: string): TaskMilestone[] {
    return this.db
      .prepare<[string], TaskMilestone>(
        `SELECT number AS milestone, name, state, target, horizon FROM milestones
         WHERE project = ? ORDER BY ${MILESTONE_ORDER}`,
      )
      .all(project);
  }

  /** `task` and `claim` are those of the call, for the log. */
  private find(
    number: number,
    field = 'milestone',
    task?: string,
    claim?: number,
  ): { project: string } {
    const found = this.db
      .prepare<[number], { project: string }>('SELECT project FROM milestones WHERE number = ?')
      .get(number);
    if (found === undefined) {
      throw new Refusal(
        'not_found',
        `${field}: there is no milestone ${number}.`,
        'Call list_projects to see the milestones.',
        task,
        claim,
      );
    }
    return found;
  }

  /** The project of a milestone that a move names. */
  projectOf(number: number): string {
    return this.find(number, 'to').project;
  }

  /** Refuses a milestone that a task of this project cannot have. */
  checkFor(project: string, number: number, field: string, task?: string, claim?: number): void {
    const own = this.find(number, field, task, claim).project;
    if (own !== project) {
      throw new Refusal(
        'invalid_input',
        `${field}: milestone ${number} belongs to ${own}, not to ${project}.`,
        `Call list_projects to see the milestones of ${project}.`,
        task,
        claim,
      );
    }
  }

  /** Refuses a number that is no milestone of this project, as the address of a page names it. */
  require(project: string, number: number): void {
    if (this.find(number).project !== project) {
      const message = `${project} has no milestone ${number}.`;
      throw new Refusal('not_found', message, 'Load the project again.');
    }
  }

  /** Returns the number of the new milestone. */
  create(project: string, input: MilestoneEdit & { name: string }, doer: Doer): number {
    return this.change((at) => {
      this.checkProject(project);
      const { lastInsertRowid } = this.db
        .prepare(
          `INSERT INTO milestones
             (project, name, description, state, target, horizon, actor, actor_key, at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          project,
          input.name,
          input.description ?? '',
          input.state ?? 'open',
          input.target ?? null,
          input.horizon ?? null,
          doer.kind,
          doer.kind === 'agent' ? doer.key.number : null,
          at,
        );
      return Number(lastInsertRowid);
    });
  }

  /** Returns the project. */
  edit(number: number, { name, description, state, target, horizon }: MilestoneEdit): string {
    return this.change(() => {
      const { project } = this.find(number);
      const set = (column: string, value: string): void => {
        this.db.prepare(`UPDATE milestones SET ${column} = ? WHERE number = ?`).run(value, number);
      };
      if (name !== undefined) {
        set('name', name);
      }
      if (description !== undefined) {
        set('description', description ?? '');
      }
      if (state !== undefined) {
        set('state', state);
      }
      // The one that is given replaces the other one.
      const when = target ?? horizon;
      if (when !== undefined && when !== null) {
        const { changes } = this.db
          .prepare(
            `UPDATE milestones SET target = :target, horizon = :horizon
             WHERE number = :number AND coalesce(target, horizon) <> :when`,
          )
          .run({ target: target ?? null, horizon: horizon ?? null, number, when });
        if (changes > 0) {
          this.turns.set(number, (this.turns.get(number) ?? 0) + 1);
        }
      }
      return project;
    });
  }

  /** What `save_milestone` does. Returns the number and the project. */
  save(input: ToolInput<'save_milestone'>, doer: Doer): { milestone: number; project: string } {
    const { milestone, project = '', name = '' } = input;
    if (milestone === undefined) {
      // The schema requires the project and the name of a new milestone.
      return { milestone: this.create(project, { ...input, name }, doer), project };
    }
    return { milestone, project: this.edit(milestone, input) };
  }

  /** The caller takes it from the tasks first, and records that the owner deleted it. */
  delete(number: number): void {
    this.db.prepare('DELETE FROM milestones WHERE number = ?').run(number);
    // As for the tasks: only a new index has no part of a deleted word (SPEC.md, R-006).
    this.db.prepare(`INSERT INTO milestone_search (milestone_search) VALUES ('rebuild')`).run();
  }
}
