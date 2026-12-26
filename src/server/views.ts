// Saved views, a part of the rules (SPEC.md, R-034). A view selects its tasks through the filter
// of `find`, so that all places agree.
import {
  CATEGORIES,
  PRIORITIES,
  type Actor,
  type SavedView,
  type ToolInput,
  type ViewFilter,
  type ViewPage,
  type ViewScope,
  type ViewSort,
} from '../shared/schemas.ts';
import { clearLog, type Db } from './database.ts';
import { Refusal } from './errors.ts';
import {
  filterCondition,
  join,
  keyOf,
  unlessArchived,
  type Moment,
  type Selection,
} from './find.ts';
import type { Change } from './projects.ts';
import type { Doer } from './rules.ts';
import { toActor } from './view.ts';

type Creator = NonNullable<ViewFilter['created_by']>[number];

/** A creator as it is stored: with the number of the key, so that a new name changes nothing. */
type StoredCreator = { kind: 'owner' | 'system' } | { kind: 'agent'; key?: number };
type StoredFilter = Omit<ViewFilter, 'created_by'> & { created_by?: StoredCreator[] };

interface Row {
  number: number;
  name: string;
  layout: SavedView['layout'];
  scope: string;
  filter: string;
  sort: string | null;
  actor: Actor['kind'];
  key_name: string | null;
}

const VIEWS = `
  SELECT views.number, views.name, layout, scope, filter, sort, actor, keys.name AS key_name
  FROM views LEFT JOIN keys ON keys.number = views.actor_key`;

/** What exists now of what a view can name. */
interface Known {
  workspaces: Set<number>;
  projects: Map<string, number>;
  statuses: Set<number>;
  keys: Map<number, string>;
}

const rankOf = (column: string, values: readonly string[]): string =>
  `CASE ${column} ${values.map((value, rank) => `WHEN '${value}' THEN ${rank}`).join(' ')} END`;

/** The place of the project of a task in the lists of the projects. */
const PROJECT_PLACE = `(
  SELECT place FROM (
    SELECT projects.key AS project, row_number() OVER (
      ORDER BY workspaces.archived_at IS NOT NULL, workspaces.position, workspaces.number,
        projects.archived_at IS NOT NULL, projects.position, projects.key) AS place
    FROM projects JOIN workspaces ON workspaces.number = projects.workspace)
  WHERE project = tasks.project)`;

/** The terms of an ORDER BY. Ties keep the order of `find` or of the board. */
function orderOf({ by, descending }: ViewSort): string {
  const direction = descending ? 'DESC' : 'ASC';
  const terms: Record<ViewSort['by'], string[]> = {
    priority: [rankOf('tasks.priority', PRIORITIES)],
    due: ['tasks.due'],
    created: ['tasks.created_at'],
    since: ['tasks.since'],
    title: ['title_key(tasks.title)'],
    status: [
      rankOf('tasks.category', CATEGORIES),
      '(SELECT position FROM statuses WHERE statuses.number = tasks.status)',
    ],
    project: [PROJECT_PLACE],
  };
  // A task without a due date is last in both directions.
  const last = by === 'due' ? ['tasks.due IS NULL'] : [];
  return [...last, ...terms[by].map((term) => `${term} ${direction}`)].join(', ');
}

/** A value that is gone selects nothing. An empty list stays, so a view never becomes wider. */
function scopeNow(scope: ViewScope, { workspaces, projects }: Known): ViewScope {
  if (scope === 'all') {
    return scope;
  }
  return 'workspaces' in scope
    ? { workspaces: scope.workspaces.filter((number) => workspaces.has(number)) }
    : { projects: scope.projects.filter((key) => projects.has(key)) };
}

function filterNow({ created_by, statuses, ...filter }: StoredFilter, known: Known): ViewFilter {
  const creators = created_by?.map((creator): Creator => {
    if (creator.kind !== 'agent' || creator.key === undefined) {
      return { kind: creator.kind };
    }
    // A key is never deleted.
    return { kind: 'agent', name: known.keys.get(creator.key) ?? '', key: creator.key };
  });
  return {
    ...filter,
    ...(statuses === undefined
      ? {}
      : { statuses: statuses.filter((number) => known.statuses.has(number)) }),
    ...(creators === undefined ? {} : { created_by: creators }),
  };
}

function touches(scope: ViewScope, workspace: number, { projects }: Known): boolean {
  if (scope === 'all') {
    return true;
  }
  return 'workspaces' in scope
    ? scope.workspaces.includes(workspace)
    : scope.projects.some((key) => projects.get(key) === workspace);
}

export class Views {
  constructor(
    private readonly db: Db,
    private readonly change: Change,
    private readonly moment: () => Moment,
  ) {}

  private readKnown(): Known {
    const numbers = (sql: string): Set<number> =>
      new Set(this.db.prepare<[], number>(sql).pluck().all());
    return {
      workspaces: numbers('SELECT number FROM workspaces'),
      statuses: numbers('SELECT number FROM statuses'),
      projects: new Map(
        this.db
          .prepare<[], { key: string; workspace: number }>('SELECT key, workspace FROM projects')
          .all()
          .map(({ key, workspace }) => [key, workspace]),
      ),
      keys: new Map(
        this.db
          .prepare<[], { number: number; name: string }>('SELECT number, name FROM keys')
          .all()
          .map(({ number, name }) => [number, name]),
      ),
    };
  }

  private find(number: number): Row {
    const row = this.db.prepare<[number], Row>(`${VIEWS} WHERE views.number = ?`).get(number);
    if (row === undefined) {
      throw new Refusal(
        'not_found',
        `There is no view ${number}.`,
        'Call list_projects to see the views.',
      );
    }
    return row;
  }

  private toView(row: Row, known: Known): SavedView {
    const { number, name, layout, scope, filter, sort, ...creator } = row;
    return {
      view: number,
      name,
      scope: scopeNow(JSON.parse(scope) as ViewScope, known),
      filter: filterNow(JSON.parse(filter) as StoredFilter, known),
      sort: sort === null ? null : (JSON.parse(sort) as ViewSort),
      layout,
      created_by: toActor(creator),
    };
  }

  show(number: number): SavedView {
    return this.toView(this.find(number), this.readKnown());
  }

  /** The statuses that a filter names, for the page of its view. */
  statusNames(numbers: number[]): ViewPage['filter_statuses'] {
    return this.db
      .prepare<[string], ViewPage['filter_statuses'][number]>(
        `SELECT statuses.number AS status, statuses.name, projects.name AS project
         FROM statuses JOIN projects ON projects.key = statuses.project
         WHERE statuses.number IN (SELECT value FROM json_each(?))
         ORDER BY statuses.number`,
      )
      .all(JSON.stringify(numbers));
  }

  /** The views in the order of their numbers, all or those that a workspace has a part in. */
  list(workspace?: number): SavedView[] {
    const known = this.readKnown();
    return this.db
      .prepare<[], Row>(`${VIEWS} ORDER BY views.number`)
      .all()
      .map((row) => this.toView(row, known))
      .filter(({ scope }) => workspace === undefined || touches(scope, workspace, known));
  }

  names(): Pick<SavedView, 'view' | 'name'>[] {
    return this.db
      .prepare<[], Pick<SavedView, 'view' | 'name'>>(
        'SELECT number AS view, name FROM views ORDER BY number',
      )
      .all();
  }

  /** The tasks of a view now, and their order. */
  selection(number: number): Selection {
    const { scope, filter, sort } = this.show(number);
    const moment = this.moment();
    const named = scope !== 'all' && 'projects' in scope ? scope.projects : [];
    return {
      condition: join(
        [
          ...(scope === 'all' ? [] : [filterCondition(this.db, scope, moment)]),
          filterCondition(this.db, filter, moment),
          unlessArchived(named),
        ],
        'AND',
      ),
      order: sort === null ? null : orderOf(sort),
    };
  }

  private checkScope(scope: ViewScope): void {
    if (scope === 'all') {
      return;
    }
    const known = this.readKnown();
    const [field, thing, missing] =
      'workspaces' in scope
        ? ([
            'workspaces',
            'workspace',
            scope.workspaces.find((number) => !known.workspaces.has(number)),
          ] as const)
        : ([
            'projects',
            'project',
            scope.projects.find((key) => !known.projects.has(key)),
          ] as const);
    if (missing !== undefined) {
      throw new Refusal(
        'not_found',
        `scope.${field}: there is no ${thing} ${missing}.`,
        'Call list_projects to see what there is.',
      );
    }
  }

  /** Refuses a filter that names a thing which does not exist, as `find` does. */
  private toStored(filter: ViewFilter): StoredFilter {
    filterCondition(this.db, filter, this.moment());
    const { created_by, ...rest } = filter;
    return {
      ...rest,
      ...(created_by === undefined
        ? {}
        : {
            created_by: created_by.map((creator): StoredCreator => {
              const key = creator.kind === 'agent' ? keyOf(this.db, creator) : undefined;
              return key === undefined ? { kind: creator.kind } : { kind: 'agent', key };
            }),
          }),
    };
  }

  /** What `save_view` and the forms of the owner do. Returns the number. */
  save(input: Omit<ToolInput<'save_view'>, 'request_id'>, doer: Doer): number {
    return this.change(() => {
      const { view, name, layout, scope, filter, sort } = input;
      if (view !== undefined) {
        this.find(view);
      }
      if (scope !== undefined) {
        this.checkScope(scope);
      }
      const columns = Object.entries({
        name,
        layout,
        scope: scope === undefined ? undefined : JSON.stringify(scope),
        filter: filter === undefined ? undefined : JSON.stringify(this.toStored(filter ?? {})),
        sort: sort === undefined || sort === null ? sort : JSON.stringify(sort),
      }).filter(([, value]) => value !== undefined);
      if (view !== undefined) {
        for (const [column, value] of columns) {
          this.db.prepare(`UPDATE views SET ${column} = ? WHERE number = ?`).run(value, view);
        }
        return view;
      }
      // The schema requires the name, the scope and the layout of a new view.
      const all = { filter: '{}', sort: null, ...Object.fromEntries(columns) };
      const { lastInsertRowid } = this.db
        .prepare(
          `INSERT INTO views (name, layout, scope, filter, sort, actor, actor_key)
           VALUES (@name, @layout, @scope, @filter, @sort, @actor, @actor_key)`,
        )
        .run({
          ...all,
          actor: doer.kind,
          actor_key: doer.kind === 'agent' ? doer.key.number : null,
        });
      return Number(lastInsertRowid);
    });
  }

  /**
   * Leaves only the entry that the owner deleted a view (SPEC.md, R-006). The answer is false
   * when another program still keeps the old text in the log of the database.
   */
  remove(number: number): boolean {
    let isGone = false;
    this.change(
      (at) => {
        this.find(number);
        this.db.prepare('DELETE FROM views WHERE number = ?').run(number);
        this.db
          .prepare(`INSERT INTO deletions (kind, actor, at) VALUES ('view', 'owner', ?)`)
          .run(at);
      },
      () => {
        isGone = clearLog(this.db);
      },
    );
    return isGone;
  }
}
