// The statuses of a project, a part of the rules (SPEC.md, R-003).
import {
  CATEGORIES,
  type Actor,
  type Category,
  type ProjectStatus,
  type StatusName,
  type ToolInput,
} from '../shared/schemas.ts';
import type { Db } from './database.ts';
import { Refusal } from './errors.ts';
import type { Change } from './projects.ts';
import type { Doer } from './rules.ts';
import { categoryName, toActor } from './view.ts';

/** The default status of a category, which each move to it uses. Takes the category. */
export const defaultStatus = (project: string): string => `(
  SELECT number FROM statuses WHERE project = ${project} AND category = ?
  ORDER BY position, number LIMIT 1)`;

const CATEGORY_ORDER = `CASE category ${CATEGORIES.map((category, place) => `WHEN '${category}' THEN ${place}`).join(' ')} END`;

interface Stored extends StatusName {
  category: Category;
  position: number;
  actor: Actor['kind'];
  key_name: string | null;
  tasks: number;
}

/** A status as `list_projects` shows it. */
export interface ListedStatus extends StatusName {
  project: string;
  category: Category;
  position: number;
  created_by: Actor;
}

/** What a removal did to tasks. */
export interface Removal {
  from: string;
  to: string;
  tasks: string[];
}

/** A new project has one status for each category, named like it. */
export function addFirstStatuses(db: Db, project: string): void {
  const add = db.prepare(
    `INSERT INTO statuses (project, category, name, position, actor)
     VALUES (?, ?, ?, 1, 'system')`,
  );
  for (const category of CATEGORIES) {
    add.run(project, category, categoryName(category));
  }
}

/** Puts one entry of a list at this place, from 1. A larger number means the end. */
export function placeAt<Id extends string | number>(
  db: Db,
  update: string,
  all: Id[],
  id: Id,
  position: number,
): void {
  const order = all.filter((other) => other !== id);
  order.splice(position - 1, 0, id);
  const statement = db.prepare(update);
  order.forEach((other, index) => {
    statement.run(index + 1, other);
  });
}

export class Statuses {
  constructor(
    private readonly db: Db,
    private readonly change: Change,
    /** Refuses a project that does not exist. */
    private readonly checkProject: (key: string) => unknown,
  ) {}

  private listStored(project: string): Stored[] {
    return this.db
      .prepare<[string], Stored>(
        `SELECT statuses.number AS status, category, statuses.name, position, actor,
           keys.name AS key_name,
           (SELECT count(*) FROM tasks WHERE tasks.status = statuses.number) AS tasks
         FROM statuses LEFT JOIN keys ON keys.number = statuses.actor_key
         WHERE project = ? ORDER BY ${CATEGORY_ORDER}, position, statuses.number`,
      )
      .all(project);
  }

  private find(project: string, number: number): Stored {
    this.checkProject(project);
    const status = this.listStored(project).find((other) => other.status === number);
    if (status === undefined) {
      throw new Refusal(
        'not_found',
        `There is no status ${number} in ${project}.`,
        'Call list_projects to see the statuses.',
      );
    }
    return status;
  }

  private listCategory(project: string, category: Category): Stored[] {
    return this.listStored(project).filter((status) => status.category === category);
  }

  list(project: string): ListedStatus[] {
    return this.listStored(project).map(({ status, category, name, position, ...creator }) => ({
      project,
      status,
      category,
      name,
      position,
      created_by: toActor(creator),
    }));
  }

  /** What the page of a project shows. */
  page(project: string): ProjectStatus[] {
    const all = this.listStored(project);
    return all.map(({ status, category, name, position, tasks, ...creator }) => {
      const targets = all
        .filter((other) => other.category === category && other.status !== status)
        .map((other) => ({ status: other.status, name: other.name }));
      return {
        status,
        category,
        name,
        position,
        created_by: toActor(creator),
        tasks,
        actions: targets.length > 0 ? ['delete'] : [],
        targets,
      };
    });
  }

  /** What a task can change to. Nothing, when its category has one status. */
  choices(project: string, category: Category): StatusName[] {
    const all = this.listCategory(project, category);
    return all.length > 1 ? all.map(({ status, name }) => ({ status, name })) : [];
  }

  /** The category of a status of this project, which a column of its board has. */
  categoryOf(project: string, number: number): Category {
    const status = this.listStored(project).find((other) => other.status === number);
    if (status === undefined) {
      const problem = `column: ${project} has no status ${number}.`;
      throw new Refusal('invalid_input', problem, `Load the board of ${project} again.`);
    }
    return status.category;
  }

  /** Whether the project still has this status in this category. */
  has(project: string, number: number, category: Category): boolean {
    return this.listStored(project).some(
      (other) => other.status === number && other.category === category,
    );
  }

  /** The status of this number, when this task can have it. */
  checkFor(
    { id, project, category }: { id: string; project: string; category: Category },
    number: number,
  ): StatusName {
    const status = this.listStored(project).find((other) => other.status === number);
    if (status === undefined) {
      throw new Refusal(
        'invalid_input',
        `changes.status: ${project} has no status ${number}.`,
        `Call list_projects to see the statuses of ${project}.`,
        id,
      );
    }
    if (status.category !== category) {
      throw new Refusal(
        'invalid_input',
        `changes.status: ${number} is a status of ${categoryName(status.category)}, and ${id} is in ${categoryName(category)}.`,
        `Use a status of ${categoryName(category)}. Only a move, such as move_task, changes the category.`,
        id,
      );
    }
    return status;
  }

  private place(project: string, category: Category, number: number, position: number): void {
    const all = this.listCategory(project, category).map(({ status }) => status);
    placeAt(this.db, 'UPDATE statuses SET position = ? WHERE number = ?', all, number, position);
  }

  /** Returns the number of the new status. */
  add(
    project: string,
    input: { category: Category; name: string; position?: number | undefined },
    doer: Doer,
  ): number {
    return this.change(() => {
      this.checkProject(project);
      const { category, name, position } = input;
      const { lastInsertRowid } = this.db
        .prepare(
          `INSERT INTO statuses (project, category, name, position, actor, actor_key)
           VALUES (?, ?, ?,
             (SELECT max(position) + 1 FROM statuses WHERE project = ? AND category = ?), ?, ?)`,
        )
        .run(
          project,
          category,
          name,
          project,
          category,
          doer.kind,
          doer.kind === 'agent' ? doer.key.number : null,
        );
      const number = Number(lastInsertRowid);
      if (position !== undefined) {
        this.place(project, category, number, position);
      }
      return number;
    });
  }

  edit(
    project: string,
    number: number,
    { name, position }: { name?: string | undefined; position?: number | undefined },
  ): void {
    this.change(() => {
      const { category } = this.find(project, number);
      if (name !== undefined) {
        this.db.prepare('UPDATE statuses SET name = ? WHERE number = ?').run(name, number);
      }
      if (position !== undefined) {
        this.place(project, category, number, position);
      }
    });
  }

  /** What `save_status` does. Returns the number. */
  save(input: ToolInput<'save_status'>, doer: Doer): number {
    const { project, status, category = 'backlog', name = '', position } = input;
    if (status === undefined) {
      // The schema requires the category and the name of a new status.
      return this.add(project, { category, name, position }, doer);
    }
    this.edit(project, status, { name: input.name, position });
    return status;
  }

  /** Removes a status and moves its tasks to the target. The caller records their history. */
  remove(project: string, number: number, target: number | undefined): Removal {
    return this.change(() => {
      const status = this.find(project, number);
      const others = this.listCategory(project, status.category).filter(
        (other) => other.status !== number,
      );
      const [first] = others;
      if (first === undefined) {
        const problem = `${status.name} is the last status of ${categoryName(status.category)}.`;
        throw new Refusal('conflict', problem, '');
      }
      const to = others.find((other) => other.status === target);
      if (target !== undefined && to === undefined) {
        const problem = `target: must be another status of ${categoryName(status.category)} in ${project}.`;
        throw new Refusal('invalid_input', problem, '');
      }
      if (to === undefined && status.tasks > 0) {
        const problem = 'target: is required, because tasks have this status.';
        throw new Refusal('invalid_input', problem, '');
      }
      const tasks = this.db
        .prepare<[number], string>('SELECT id FROM tasks WHERE status = ? ORDER BY row')
        .pluck()
        .all(number);
      // Without a target, there is no task.
      this.db
        .prepare('UPDATE tasks SET status = ? WHERE status = ?')
        .run(to?.status ?? null, number);
      this.db.prepare('DELETE FROM statuses WHERE number = ?').run(number);
      // Numbers the others again, in their order.
      this.place(project, status.category, first.status, 1);
      return { from: status.name, to: to?.name ?? '', tasks };
    });
  }
}
