// Workspaces and projects. A part of the rules, for MCP and for the web API (SPEC.md, C-004).
import type {
  Actor,
  Deletion,
  Project,
  ProjectList,
  ProjectPage,
  FindChoices,
  StructureAction,
  ToolInput,
  Workspace,
} from '../shared/schemas.ts';
import { hashSecret } from './access.ts';
import { clearLog, type Db } from './database.ts';
import { Refusal, WrongFields } from './errors.ts';
import type { Doer } from './rules.ts';
import { Milestones, type DescribedMilestone } from './milestones.ts';
import { placeProject, type Spot } from './order.ts';
import { toActor } from './view.ts';

/** Runs a change completely or not at all, as the rules do it. */
export type Change = <Result>(
  work: (at: string) => Result,
  finish?: (result: Result) => void,
) => Result;

/** The keys of the projects that are archived themselves or through their workspace. */
export const ARCHIVED_PROJECTS = `
  SELECT projects.key FROM projects JOIN workspaces ON workspaces.number = projects.workspace
  WHERE projects.archived_at IS NOT NULL OR workspaces.archived_at IS NOT NULL`;

const DELETED_LIST = 20;

interface Creator {
  actor: Actor['kind'];
  key_name: string | null;
}

interface StoredWorkspace extends Creator {
  number: number;
  name: string;
  archived: 0 | 1;
}

interface StoredProject extends Creator {
  key: string;
  name: string;
  workspace: number;
  workspace_name: string;
  /** Its place in the order of all projects, also the archived ones. */
  position: number;
  repository: string | null;
  description: string;
  /** Itself. */
  archived: 0 | 1;
  workspace_archived: 0 | 1;
  open_tasks: number;
  /** Whether it has a task, finished or not. */
  used: 0 | 1;
}

/** Puts one entry of a list at this place, from 1. A larger number means the end. */
function placeAt(db: Db, update: string, all: number[], id: number, position: number): void {
  const order = all.filter((other) => other !== id);
  order.splice(position - 1, 0, id);
  const statement = db.prepare(update);
  order.forEach((other, index) => {
    statement.run(index + 1, other);
  });
}

const WORKSPACES = `
  SELECT workspaces.number, workspaces.name, archived_at IS NOT NULL AS archived, actor,
    keys.name AS key_name
  FROM workspaces LEFT JOIN keys ON keys.number = workspaces.actor_key
  ORDER BY archived, position, workspaces.number`;

// In the order of the workspaces, and in each one the archived projects last.
const PROJECTS = `
  SELECT projects.key, projects.name, projects.workspace, workspaces.name AS workspace_name,
    projects.position, repository, description, projects.actor, creator.name AS key_name,
    projects.archived_at IS NOT NULL AS archived,
    workspaces.archived_at IS NOT NULL AS workspace_archived,
    (SELECT count(*) FROM tasks
     WHERE project = projects.key AND state <> 'done') AS open_tasks,
    EXISTS (SELECT 1 FROM tasks WHERE project = projects.key) AS used
  FROM projects JOIN workspaces ON workspaces.number = projects.workspace
  LEFT JOIN keys AS creator ON creator.number = projects.actor_key
  ORDER BY workspace_archived, workspaces.position, workspaces.number, archived,
    projects.position, projects.key`;

/** What a new project has. */
interface NewProject {
  workspace?: number | undefined;
  name: string;
  key: string;
  repository?: string | null | undefined;
  description?: string | null | undefined;
  position?: number | undefined;
  archived?: boolean | undefined;
}

/** A field that is absent stays as it is. */
export interface ProjectEdit {
  name?: string | undefined;
  repository?: string | null | undefined;
  description?: string | null | undefined;
  position?: number | undefined;
  archived?: boolean | undefined;
}

export interface WorkspaceEdit {
  name?: string | undefined;
  position?: number | undefined;
  archived?: boolean | undefined;
}

/** What an agent sees of the workspaces and the projects. */
export interface Structure {
  workspaces: { workspace: number; name: string; archived: boolean; created_by: Actor }[];
  projects: {
    key: string;
    name: string;
    workspace: number;
    repository: string | null;
    description: string;
    archived: boolean;
    open_tasks: number;
    created_by: Actor;
  }[];
  labels: { project: string; labels: string[] }[];
  milestones: DescribedMilestone[];
}

function isArchived({ archived, workspace_archived }: StoredProject): boolean {
  return archived === 1 || workspace_archived === 1;
}

function actions(archived: 0 | 1, canDelete: boolean): StructureAction[] {
  return [
    archived === 1 ? 'restore' : 'archive',
    ...(canDelete ? (['delete'] as const) : ([] as const)),
  ];
}

export class Projects {
  readonly milestones: Milestones;
  /** How often the place of a project changed since the start. */
  private readonly turns = new Map<string, number>();

  constructor(
    private readonly db: Db,
    private readonly change: Change,
  ) {
    this.milestones = new Milestones(db, change, (key) => this.find(key));
  }

  private listWorkspaces(): StoredWorkspace[] {
    return this.db.prepare<[], StoredWorkspace>(WORKSPACES).all();
  }

  private listStored(): StoredProject[] {
    return this.db.prepare<[], StoredProject>(PROJECTS).all();
  }

  /** The name of each project. */
  names(): Map<string, string> {
    return new Map(this.listStored().map(({ key, name }) => [key, name]));
  }

  find(key: string): StoredProject {
    const projects = this.listStored();
    const project = projects.find((other) => other.key === key);
    if (project === undefined) {
      const known = projects
        .map((other) => other.key)
        .sort()
        .slice(0, 50)
        .join(', ');
      throw new Refusal(
        'not_found',
        `There is no project ${key}.`,
        known === '' ? 'Create a project with save_project.' : `Use one of these keys: ${known}.`,
      );
    }
    return project;
  }

  private findWorkspace(number: number): StoredWorkspace {
    const workspace = this.listWorkspaces().find((other) => other.number === number);
    if (workspace === undefined) {
      throw new Refusal(
        'not_found',
        `There is no workspace ${number}.`,
        'Call list_projects to see the workspaces.',
      );
    }
    return workspace;
  }

  private listDeleted(where: string, ...values: string[]): Deletion[] {
    return this.db
      .prepare<(string | number)[], Omit<Deletion, 'by'> & { actor: 'owner' }>(
        `SELECT row AS number, kind, actor, at FROM deletions WHERE ${where}
         ORDER BY row DESC LIMIT ?`,
      )
      .all(...values, DELETED_LIST)
      .map(({ actor, ...deletion }) => ({ ...deletion, by: { kind: actor } }));
  }

  /** What the page of the projects shows. */
  list(): ProjectList {
    const workspaces = this.listWorkspaces();
    const projects = this.listStored();
    const shown = (archived: 0 | 1): Workspace[] => {
      const some = workspaces.filter((workspace) => workspace.archived === archived);
      return some.map(({ number, name, ...creator }, index) => ({
        workspace: number,
        name,
        created_by: toActor(creator),
        position: (archived === 1 ? workspaces.length - some.length : 0) + index + 1,
        actions: actions(
          archived,
          workspaces.length > 1 && !projects.some((project) => project.workspace === number),
        ),
      }));
    };
    const counts = new Map(
      this.db
        .prepare<[], { project: string; doing: number; planned: number }>(
          `SELECT project, sum(state = 'doing') AS doing, sum(state = 'next') AS planned
           FROM tasks GROUP BY project`,
        )
        .all()
        .map(({ project, doing, planned }) => [project, { doing, planned }]),
    );
    const holders = this.db
      .prepare<[], { project: string; name: string }>(
        `SELECT DISTINCT tasks.project, keys.name FROM claims
         JOIN tasks ON tasks.id = claims.task JOIN keys ON keys.number = claims.key
         WHERE claims.ended_at IS NULL ORDER BY keys.number`,
      )
      .all();
    const milestones = this.milestones.roadmap(projects);
    const nextOf = (key: string): Project['next'] => {
      const next = milestones.find(({ project }) => project.key === key);
      if (next === undefined) {
        return null;
      }
      const { milestone, name, target, horizon, progress } = next;
      return { milestone, name, target, horizon, progress };
    };
    const rows = (archived: boolean): Project[] =>
      projects
        .filter((project) => isArchived(project) === archived)
        .map(({ key, name, description, workspace, open_tasks }) => ({
          key,
          name,
          description,
          workspace,
          open_tasks,
          ...(counts.get(key) ?? { doing: 0, planned: 0 }),
          agents: holders
            .filter(({ project }) => project === key)
            .map((holder) => ({ kind: 'agent', name: holder.name })),
          next: nextOf(key),
        }));
    const last = this.db
      .prepare<[], string>(
        `SELECT project FROM tasks WHERE actor = 'owner' AND project NOT IN (${ARCHIVED_PROJECTS})
         ORDER BY row DESC LIMIT 1`,
      )
      .pluck()
      .get();
    return {
      workspaces: shown(0),
      projects: rows(false),
      total: projects.filter((project) => !isArchived(project)).length,
      archived: {
        workspaces: shown(1),
        projects: rows(true).map((project) => {
          const stored = projects.find(({ key }) => key === project.key);
          return {
            ...project,
            workspace_name: stored?.workspace_name ?? '',
            actions: stored?.workspace_archived === 0 ? ['restore'] : [],
          };
        }),
      },
      deleted: this.listDeleted(`kind IN ('project', 'workspace', 'view', 'idea')`),
      last_used: last ?? null,
    };
  }

  /** What the page of one project shows, without its tasks and ideas. */
  page(key: string): Omit<ProjectPage, 'tasks' | 'ideas'> {
    const project = this.find(key);
    const { name, workspace, workspace_name, repository, description } = project;
    const before = this.listInOrder().filter(
      (other) => other.position < project.position && !isArchived(other),
    );
    return {
      key,
      name,
      workspace: { workspace, name: workspace_name },
      repository,
      description,
      position: before.length + 1,
      archived: isArchived(project),
      created_by: toActor(project),
      actions: actions(project.archived, project.used === 0 && !this.hasMilestones(key)),
      milestones: this.milestones.page(key),
      deleted: this.listDeleted(`project = ? AND kind IN ('task', 'milestone')`, key),
    };
  }

  /** What `list_projects` returns, of one workspace or of all. */
  describe(number?: number): Structure {
    if (number !== undefined) {
      this.findWorkspace(number);
    }
    const isAsked = (workspace: number): boolean => number === undefined || workspace === number;
    const projects = this.listInOrder().filter(({ workspace }) => isAsked(workspace));
    const used = this.db
      .prepare<[], { project: string; label: string }>(
        `SELECT DISTINCT project, value AS label FROM tasks, json_each(tasks.labels)
         ORDER BY label COLLATE NOCASE, label`,
      )
      .all();
    return {
      workspaces: this.listWorkspaces()
        .filter((workspace) => isAsked(workspace.number))
        .map(({ number: workspace, name, archived, ...creator }) => ({
          workspace,
          name,
          archived: archived === 1,
          created_by: toActor(creator),
        })),
      milestones: this.milestones.list(projects.map(({ key }) => key)),
      projects: projects.map((project) => ({
        key: project.key,
        name: project.name,
        workspace: project.workspace,
        repository: project.repository,
        description: project.description,
        archived: isArchived(project),
        open_tasks: project.open_tasks,
        created_by: toActor(project),
      })),
      labels: projects.flatMap(({ key }) => {
        const labels = used.filter(({ project }) => project === key).map(({ label }) => label);
        return labels.length === 0 ? [] : [{ project: key, labels }];
      }),
    };
  }

  /** What the page Search can limit the tasks to. */
  choices(): FindChoices {
    const { projects, labels, milestones } = this.describe();
    return {
      projects: projects
        .filter(({ archived }) => !archived)
        .map(({ key, name }) => ({
          key,
          name,
          labels: labels.find(({ project }) => project === key)?.labels ?? [],
          milestones: milestones
            .filter(({ project }) => project === key)
            .map((one) => ({ milestone: one.milestone, name: one.name })),
        })),
    };
  }

  private hasMilestones(key: string): boolean {
    return this.db.prepare('SELECT 1 FROM milestones WHERE project = ?').get(key) !== undefined;
  }

  /** What the context of a task says about its project (SPEC.md, R-012). */
  about(key: string): { repository: string | null; description: string } {
    const { repository, description } = this.find(key);
    return { repository, description };
  }

  isArchived(key: string): boolean {
    return isArchived(this.find(key));
  }

  /** All projects in the order of the owner. */
  private listInOrder(): StoredProject[] {
    return this.listStored().toSorted((a, b) => a.position - b.position);
  }

  /** The place from 1, or 0 when the project is archived, and the number of its last change. */
  placeOf(key: string): { name: string; position: number; turn: number } {
    const { name } = this.find(key);
    const position = this.listOpen().findIndex((project) => project.key === key) + 1;
    return { name, position, turn: this.turns.get(key) ?? 0 };
  }

  /** A place does not count the archived projects, but they keep theirs (SPEC.md, R-087). */
  place(key: string, spot: Spot<string>): void {
    this.change(() => {
      const before = this.placeOf(key).position;
      if (!('position' in spot)) {
        const other = 'before' in spot ? spot.before : spot.after;
        this.find(other);
        if (other === key) {
          return;
        }
      }
      const all = this.listInOrder().map((project) => ({
        key: project.key,
        isCounted: !isArchived(project),
      }));
      placeProject(this.db, all, key, spot);
      if (this.placeOf(key).position !== before) {
        this.turns.set(key, (this.turns.get(key) ?? 0) + 1);
      }
    });
  }

  /** The projects that are not archived, in the order of the owner. */
  listOpen(): { key: string; name: string }[] {
    return this.listInOrder()
      .filter((project) => !isArchived(project))
      .map(({ key, name }) => ({ key, name }));
  }

  /** A key is used once, also after its project is gone, when it had a task. */
  private refuseUsedKey(key: string, doer: Doer): void {
    const isUsed = this.db.prepare('SELECT 1 FROM projects WHERE key = ?').get(key) !== undefined;
    const wasUsed =
      this.db.prepare('SELECT 1 FROM deleted_keys WHERE key_hash = ?').get(hashSecret(key)) !==
      undefined;
    if (isUsed || wasUsed) {
      const problem = isUsed
        ? `The key ${key} is used already.`
        : `The key ${key} belonged to a deleted project with tasks.`;
      // Table 4 has no `conflict` for a tool.
      throw doer.kind === 'agent'
        ? new Refusal('invalid_input', `key: ${problem}`, 'Use another key.')
        : new WrongFields([{ field: 'key', problem }], 'Use another key.', {
            code: 'conflict',
            message: problem,
          });
    }
  }

  private firstWorkspace(): number {
    const first = this.listWorkspaces().find((workspace) => workspace.archived === 0);
    if (first === undefined) {
      throw new Refusal('conflict', 'Each workspace is archived.', 'Restore a workspace first.');
    }
    return first.number;
  }

  create(input: NewProject, doer: Doer): void {
    this.change((at) => {
      const { key, name, position } = input;
      const workspace =
        input.workspace === undefined
          ? this.firstWorkspace()
          : this.findWorkspace(input.workspace).number;
      this.refuseUsedKey(key, doer);
      this.db
        .prepare(
          `INSERT INTO projects
             (key, name, created_at, workspace, position, repository, description, archived_at,
              actor, actor_key)
           VALUES (?, ?, ?, ?,
             (SELECT coalesce(max(position), 0) + 1 FROM projects), ?, ?, ?, ?, ?)`,
        )
        .run(
          key,
          name,
          at,
          workspace,
          input.repository ?? null,
          input.description ?? '',
          input.archived === true ? at : null,
          doer.kind,
          doer.kind === 'agent' ? doer.key.number : null,
        );
      if (position !== undefined) {
        this.place(key, { position });
      }
    });
  }

  edit(key: string, edit: ProjectEdit): void {
    this.change((at) => {
      this.find(key);
      const { name, repository, description, position, archived } = edit;
      const set = (column: string, value: string | number | null): void => {
        this.db.prepare(`UPDATE projects SET ${column} = ? WHERE key = ?`).run(value, key);
      };
      if (name !== undefined) {
        set('name', name);
      }
      if (repository !== undefined) {
        set('repository', repository);
      }
      if (description !== undefined) {
        set('description', description ?? '');
      }
      if (archived !== undefined) {
        this.setArchived('projects', 'key', key, archived, at);
      }
      if (position !== undefined) {
        this.place(key, { position });
      }
    });
  }

  /** An entry that is archived already keeps its time. */
  private setArchived(
    table: 'projects' | 'workspaces',
    column: 'key' | 'number',
    id: string | number,
    archived: boolean,
    at: string,
  ): void {
    this.db
      .prepare(
        `UPDATE ${table} SET archived_at = CASE WHEN ? THEN coalesce(archived_at, ?) END
         WHERE ${column} = ?`,
      )
      .run(archived ? 1 : 0, at, id);
  }

  /** What `save_project` does. Returns the key. */
  saveProject(input: ToolInput<'save_project'>, doer: Doer): string {
    const { project, name = '', key = '' } = input;
    if (project !== undefined) {
      this.edit(project, {
        name: input.name,
        repository: input.repository,
        description: input.description,
        position: input.position,
        archived: input.archived,
      });
      return project;
    }
    // The schema requires the name and the key of a new project.
    this.create({ ...input, name, key }, doer);
    return key;
  }

  createWorkspace(name: string, doer: Doer, position?: number, archived?: boolean): number {
    return this.change((at) => {
      const { lastInsertRowid } = this.db
        .prepare(
          `INSERT INTO workspaces (name, position, archived_at, actor, actor_key)
           VALUES (?, (SELECT coalesce(max(position), 0) + 1 FROM workspaces), ?, ?, ?)`,
        )
        .run(
          name,
          archived === true ? at : null,
          doer.kind,
          doer.kind === 'agent' ? doer.key.number : null,
        );
      const number = Number(lastInsertRowid);
      if (position !== undefined) {
        this.placeWorkspace(number, position);
      }
      return number;
    });
  }

  private placeWorkspace(number: number, position: number): void {
    const all = this.listWorkspaces().map((workspace) => workspace.number);
    const update = 'UPDATE workspaces SET position = ? WHERE number = ?';
    placeAt(this.db, update, all, number, position);
  }

  editWorkspace(number: number, { name, position, archived }: WorkspaceEdit): void {
    this.change((at) => {
      this.findWorkspace(number);
      if (name !== undefined) {
        this.db.prepare('UPDATE workspaces SET name = ? WHERE number = ?').run(name, number);
      }
      if (archived !== undefined) {
        this.setArchived('workspaces', 'number', number, archived, at);
      }
      if (position !== undefined) {
        this.placeWorkspace(number, position);
      }
    });
  }

  /** What `save_workspace` does. Returns the number. */
  saveWorkspace(input: ToolInput<'save_workspace'>, doer: Doer): number {
    const { workspace, name = '', position, archived } = input;
    if (workspace === undefined) {
      // The schema requires the name of a new workspace.
      return this.createWorkspace(name, doer, position, archived);
    }
    this.editWorkspace(workspace, { name: input.name, position, archived });
    return workspace;
  }

  /**
   * Leaves only the entry that the owner deleted a project (SPEC.md, R-006). The answer is false
   * when another program still keeps the old text in the log of the database.
   */
  remove(key: string, typed: string): boolean {
    return this.delete((at) => {
      const { used } = this.find(key);
      if (typed.trim() !== key) {
        const problem = `Type ${key} to delete the project.`;
        throw new WrongFields([{ field: 'key', problem }], '');
      }
      if (used === 1) {
        throw new Refusal('conflict', `${key} has tasks, so it cannot be deleted.`, '');
      }
      if (this.hasMilestones(key)) {
        throw new Refusal('conflict', `${key} has milestones, so it cannot be deleted.`, '');
      }
      // The numbers of its tasks count on, also when the owner deleted each one.
      this.db
        .prepare(
          `INSERT INTO deleted_keys (key_hash)
           SELECT ? FROM projects WHERE key = ? AND last_number > 0`,
        )
        .run(hashSecret(key), key);
      this.db.prepare('DELETE FROM idea_projects WHERE project = ?').run(key);
      this.db.prepare('DELETE FROM projects WHERE key = ?').run(key);
      this.db.prepare('UPDATE deletions SET project = NULL WHERE project = ?').run(key);
      this.recordDeletion('project', at);
      // An Undo of this project must not move a new one with the same key.
      this.turns.set(key, (this.turns.get(key) ?? 0) + 1);
    });
  }

  removeWorkspace(number: number): boolean {
    return this.delete((at) => {
      this.findWorkspace(number);
      if (this.listStored().some((project) => project.workspace === number)) {
        const problem = 'This workspace has projects, so it cannot be deleted.';
        throw new Refusal('conflict', problem, '');
      }
      if (this.listWorkspaces().length === 1) {
        throw new Refusal('conflict', 'The last workspace cannot be deleted.', '');
      }
      this.db.prepare('DELETE FROM workspaces WHERE number = ?').run(number);
      this.recordDeletion('workspace', at);
    });
  }

  private recordDeletion(kind: 'project' | 'workspace', at: string): void {
    this.db.prepare(`INSERT INTO deletions (kind, actor, at) VALUES (?, 'owner', ?)`).run(kind, at);
  }

  private delete(work: (at: string) => void): boolean {
    let isGone = false;
    this.change(work, () => {
      isGone = clearLog(this.db);
    });
    return isGone;
  }
}
