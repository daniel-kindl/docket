// The milestones of the projects, a part of the rules (SPEC.md, R-038).
import type {
  Actor,
  Horizon,
  ListedMilestone,
  MilestoneState,
  ProjectMilestone,
  TaskMilestone,
  ToolInput,
} from '../shared/schemas.ts';
import type { Db } from './database.ts';
import { Refusal } from './errors.ts';
import type { Change } from './projects.ts';
import type { Doer } from './rules.ts';
import { toActor } from './view.ts';

/** The open ones first, by target date, then Now, Next and Later. */
export const MILESTONE_KEYS = [
  `milestones.state = 'reached'`,
  'milestones.target IS NULL',
  'milestones.target',
  `CASE milestones.horizon WHEN 'now' THEN 0 WHEN 'next' THEN 1 ELSE 2 END`,
  'milestones.number',
];
export const MILESTONE_ORDER = MILESTONE_KEYS.join(', ');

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

export class Milestones {
  constructor(
    private readonly db: Db,
    private readonly change: Change,
    /** Refuses a project that does not exist. */
    private readonly checkProject: (key: string) => unknown,
  ) {}

  /** One query for all of them, with their progress. */
  private select(column: 'project' | 'number', values: (string | number)[]): Stored[] {
    return this.db
      .prepare<[string], Stored>(
        `SELECT milestones.number AS milestone, milestones.project, milestones.name,
           milestones.description, milestones.state, milestones.target, milestones.horizon,
           milestones.actor, keys.name AS key_name,
           count(tasks.row) FILTER (WHERE tasks.category = 'completed') AS completed,
           count(tasks.row) FILTER (WHERE tasks.category <> 'cancelled') AS total
         FROM milestones LEFT JOIN keys ON keys.number = milestones.actor_key
         LEFT JOIN tasks ON tasks.milestone = milestones.number
         WHERE milestones.${column} IN (SELECT value FROM json_each(?))
         GROUP BY milestones.number ORDER BY ${MILESTONE_ORDER}`,
      )
      .all(JSON.stringify(values));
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
        this.db
          .prepare('UPDATE milestones SET target = ?, horizon = ? WHERE number = ?')
          .run(target ?? null, horizon ?? null, number);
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
