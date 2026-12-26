// The form of a saved view. It sends the fields as they are, and the server says what is wrong.
// An edit sends only what the owner changed, so that each other part stays.
import { useMutation, useQuery } from '@tanstack/react-query';
import { useState, type JSX } from 'react';
import type {
  Category,
  Key,
  Priority,
  ProjectList,
  ProjectStatus,
  ViewFilter,
  ViewPage,
  ViewScope,
} from '../shared/schemas.ts';
import { queries, send } from './api.ts';
import { actorName, CATEGORY_NAMES, PRIORITY_NAMES } from './format.ts';
import { Field, FormEnd, Pending } from './parts.tsx';

const DAYS = {
  yesterday: 'Yesterday',
  today: 'Today',
  tomorrow: 'Tomorrow',
  last_week: 'Last week',
  this_week: 'This week',
  next_week: 'Next week',
  last_month: 'Last month',
  this_month: 'This month',
  next_month: 'Next month',
};
const DUE_WORDS = { overdue: 'Overdue', none: 'No date', ...DAYS };
const { tomorrow: _, next_week: __, next_month: ___, ...PAST_WORDS } = DAYS;
const CLAIMS = { none: 'No claim', held: 'Held', stale: 'Stale' };
/** What the columns of a board can be. Empty is by status or category. */
const GROUPS = { '': 'Status', priority: 'Priority', label: 'Label', project: 'Project' };
const SORTS = {
  priority: 'Priority',
  due: 'Due date',
  created: 'Created',
  since: 'Time in step',
  title: 'Title',
  status: 'Status',
  project: 'Project',
};
const BETWEEN = 'between';

/** A word, two days, or nothing. */
interface DayChoice {
  word: string;
  from: string;
  to: string;
}

interface State {
  name: string;
  layout: string;
  group: string;
  scope: 'all' | 'workspaces' | 'projects';
  workspaces: number[];
  projects: string[];
  text: string;
  categories: Category[];
  priorities: Priority[];
  statuses: number[];
  /** The filter names statuses that are all deleted, so it selects nothing. */
  deletedStatus: boolean;
  labels: string;
  due: DayChoice;
  completed: DayChoice;
  owner: boolean;
  anyAgent: boolean;
  /** The numbers of their keys. A key keeps its number, and another one can take its name. */
  agents: number[];
  system: boolean;
  claim: string;
  sort: string;
  direction: 'asc' | 'desc';
}

function toChoice(value: ViewFilter['due']): DayChoice {
  if (value === undefined || typeof value === 'string') {
    return { word: value ?? '', from: '', to: '' };
  }
  return { word: BETWEEN, from: value.from ?? '', to: value.to ?? '' };
}

function toState(view: ViewPage | undefined, preset: ViewScope | undefined): State {
  const scope = view?.scope ?? preset ?? 'all';
  const filter = view?.filter ?? {};
  const creators = filter.created_by ?? [];
  return {
    name: view?.name ?? '',
    layout: view?.layout ?? 'board',
    group: view?.group ?? '',
    scope: scope === 'all' ? 'all' : 'workspaces' in scope ? 'workspaces' : 'projects',
    workspaces: scope !== 'all' && 'workspaces' in scope ? scope.workspaces : [],
    projects: scope !== 'all' && 'projects' in scope ? scope.projects : [],
    text: filter.text ?? '',
    categories: filter.categories ?? [],
    priorities: filter.priorities ?? [],
    statuses: filter.statuses ?? [],
    deletedStatus: filter.statuses?.length === 0,
    labels: filter.labels?.join(', ') ?? '',
    due: toChoice(filter.due),
    completed: toChoice(filter.completed),
    owner: creators.some(({ kind }) => kind === 'owner'),
    anyAgent: creators.some((creator) => creator.kind === 'agent' && creator.key === undefined),
    agents: creators.flatMap((creator) =>
      creator.kind === 'agent' && creator.key !== undefined ? [creator.key] : [],
    ),
    system: creators.some(({ kind }) => kind === 'system'),
    claim: filter.claim ?? '',
    sort: view?.saved_sort?.by ?? '',
    direction: view?.saved_sort?.descending === true ? 'desc' : 'asc',
  };
}

function scopeOf({ scope, workspaces, projects }: State): unknown {
  if (scope === 'all') {
    return scope;
  }
  return scope === 'workspaces' ? { workspaces } : { projects };
}

const dayOf = ({ word, from, to }: DayChoice): unknown => (word === BETWEEN ? { from, to } : word);

const list = (field: string, values: unknown[]): object =>
  values.length === 0 ? {} : { [field]: values };

/** An empty list of statuses stays only for those that are gone, so the view does not widen. */
function statusesOf({ statuses, deletedStatus }: State): number[] | undefined {
  if (statuses.length > 0) {
    return statuses;
  }
  return deletedStatus ? [] : undefined;
}

function filterOf(state: State): object {
  const creators = [
    ...(state.owner ? [{ kind: 'owner' }] : []),
    ...state.agents.map((key) => ({ kind: 'agent', key })),
    ...(state.anyAgent ? [{ kind: 'agent' }] : []),
    ...(state.system ? [{ kind: 'system' }] : []),
  ];
  const statuses = statusesOf(state);
  return {
    text: state.text,
    ...list('categories', state.categories),
    ...list('priorities', state.priorities),
    ...(statuses === undefined ? {} : { statuses }),
    labels: state.labels,
    due: dayOf(state.due),
    completed: dayOf(state.completed),
    ...list('created_by', creators),
    claim: state.claim,
  };
}

const sortOf = ({ sort, direction }: State): unknown =>
  sort === '' ? null : { by: sort, descending: direction === 'desc' };

const isSame = (one: unknown, other: unknown): boolean =>
  JSON.stringify(one) === JSON.stringify(other);

/** All fields of a new view, and of an edit those that are not as before. */
function toBody(state: State, initial: State, view: ViewPage | undefined): object {
  const all = (of: State): [string, unknown][] => [
    ['name', of.name],
    ['layout', of.layout],
    ['group', of.group === '' ? null : of.group],
    ['scope', scopeOf(of)],
    ['filter', filterOf(of)],
    ['sort', sortOf(of)],
  ];
  const before = new Map(all(initial));
  return Object.fromEntries(
    all(state).filter(([field, value]) => view === undefined || !isSame(value, before.get(field))),
  );
}

function Checks<Value extends string | number>({
  title,
  options,
  chosen,
  onChange,
}: {
  title: string;
  options: [Value, string][];
  chosen: Value[];
  onChange: (chosen: Value[]) => void;
}): JSX.Element {
  return (
    <fieldset>
      <legend>{title}</legend>
      <div className="checks">
        {options.map(([value, label]) => (
          <label key={value} className="check">
            <input
              type="checkbox"
              checked={chosen.includes(value)}
              onChange={({ target }) => {
                onChange(
                  target.checked ? [...chosen, value] : chosen.filter((other) => other !== value),
                );
              }}
            />
            {label}
          </label>
        ))}
      </div>
    </fieldset>
  );
}

function Select({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: string;
  options: Record<string, string>;
  onChange: (value: string) => void;
}): JSX.Element {
  return (
    <Field label={label} name={label}>
      <select
        aria-label={label}
        value={value}
        onChange={({ target }) => {
          onChange(target.value);
        }}
      >
        {Object.entries(options).map(([option, name]) => (
          <option key={option} value={option}>
            {name}
          </option>
        ))}
      </select>
    </Field>
  );
}

function DayFields({
  label,
  choice,
  words,
  onChange,
}: {
  label: string;
  choice: DayChoice;
  words: Record<string, string>;
  onChange: (choice: DayChoice) => void;
}): JSX.Element {
  const date = (end: 'from' | 'to'): JSX.Element => (
    <Field
      label={`${label} ${end}`}
      name={`${label} ${end}`}
      type="date"
      required={false}
      value={choice[end]}
      onChange={({ target }) => {
        onChange({ ...choice, [end]: target.value });
      }}
    />
  );
  return (
    <>
      <Select
        label={label}
        value={choice.word}
        options={{ '': 'Any', ...words, [BETWEEN]: 'Between' }}
        onChange={(word) => {
          onChange({ ...choice, word });
        }}
      />
      {choice.word === BETWEEN && (
        <div className="pair">
          {date('from')}
          {date('to')}
        </div>
      )}
    </>
  );
}

interface FieldsProps {
  state: State;
  set: (change: Partial<State>) => void;
  data: ProjectList;
}

function ScopeFields({ state, set, data }: FieldsProps): JSX.Element {
  const workspaces = [...data.workspaces, ...data.archived.workspaces];
  const projects = [...data.projects, ...data.archived.projects];
  return (
    <>
      <Select
        label="Scope"
        value={state.scope}
        options={{ all: 'All projects', workspaces: 'Workspaces', projects: 'Projects' }}
        onChange={(scope) => {
          set({ scope: scope as State['scope'] });
        }}
      />
      {state.scope === 'workspaces' && (
        <Checks
          title="Workspaces"
          options={workspaces.map(({ workspace, name }) => [workspace, name])}
          chosen={state.workspaces}
          onChange={(chosen) => {
            set({ workspaces: chosen });
          }}
        />
      )}
      {state.scope === 'projects' && (
        <Checks
          title="Projects"
          options={projects.map(({ key, name }) => [key, name])}
          chosen={state.projects}
          onChange={(chosen) => {
            set({ projects: chosen });
          }}
        />
      )}
    </>
  );
}

/**
 * The statuses of the one project of the scope, and those that the filter has from other places,
 * which the owner can only remove.
 */
function StatusFields({
  state,
  set,
  statuses,
  projectName,
  view,
}: Omit<FieldsProps, 'data'> & {
  statuses: ProjectStatus[];
  projectName: string;
  view: ViewPage | undefined;
}): JSX.Element | null {
  // The names of the statuses that were in the filter or that the owner checked.
  const [names, setNames] = useState(
    () =>
      new Map(
        view?.filter_statuses.map(({ status, name, project }) => [status, `${project}: ${name}`]),
      ),
  );
  const own = new Set(statuses.map(({ status }) => status));
  const others = [...new Set([...(view?.filter.statuses ?? []), ...state.statuses])].filter(
    (number) => !own.has(number),
  );
  const options: [number | 'deleted', string][] = [
    ...statuses.map(({ status, name }): [number, string] => [status, name]),
    ...others.map((number): [number, string] => [number, names.get(number) ?? '']),
    ...(view?.filter.statuses?.length === 0
      ? [['deleted', 'Deleted status'] satisfies ['deleted', string]]
      : []),
  ];
  if (options.length === 0) {
    return null;
  }
  return (
    <Checks
      title="Status"
      options={options}
      chosen={[...state.statuses, ...(state.deletedStatus ? ['deleted' as const] : [])]}
      onChange={(chosen) => {
        const numbers = chosen.filter((value) => value !== 'deleted');
        setNames((old) => {
          const added = statuses
            .filter(({ status }) => numbers.includes(status))
            .map(({ status, name }): [number, string] => [status, `${projectName}: ${name}`]);
          return new Map([...old, ...added]);
        });
        set({ statuses: numbers, deletedStatus: chosen.includes('deleted') });
      }}
    />
  );
}

function FilterFields({
  state,
  set,
  statuses,
  projectName,
  keys,
  view,
}: Omit<FieldsProps, 'data'> & {
  statuses: ProjectStatus[];
  projectName: string;
  keys: Key[];
  view: ViewPage | undefined;
}): JSX.Element {
  // The keys of now, and those of the view that the page does not have yet.
  const agents = new Map([
    ...(view?.filter.created_by ?? []).flatMap((creator): [number, string][] =>
      creator.kind === 'agent' && creator.key !== undefined
        ? [[creator.key, creator.name ?? '']]
        : [],
    ),
    ...keys.map(({ number, name }): [number, string] => [number, name]),
  ]);
  const creators = [
    ...(state.owner ? ['owner'] : []),
    ...state.agents.map((key) => `key ${key}`),
    ...(state.anyAgent ? ['any'] : []),
    ...(state.system ? ['system'] : []),
  ];
  return (
    <>
      <Field
        label="Text"
        name="text"
        required={false}
        maxLength={200}
        value={state.text}
        onChange={({ target }) => {
          set({ text: target.value });
        }}
      />
      <Checks
        title="Category"
        options={Object.entries(CATEGORY_NAMES) as [Category, string][]}
        chosen={state.categories}
        onChange={(categories) => {
          set({ categories });
        }}
      />
      <StatusFields
        state={state}
        set={set}
        statuses={statuses}
        projectName={projectName}
        view={view}
      />
      <Checks
        title="Priority"
        options={Object.entries(PRIORITY_NAMES) as [Priority, string][]}
        chosen={state.priorities}
        onChange={(priorities) => {
          set({ priorities });
        }}
      />
      <Field
        label="Labels"
        name="labels"
        required={false}
        placeholder="map, night"
        value={state.labels}
        onChange={({ target }) => {
          set({ labels: target.value });
        }}
      />
      <DayFields
        label="Due"
        choice={state.due}
        words={DUE_WORDS}
        onChange={(due) => {
          set({ due });
        }}
      />
      <DayFields
        label="Completed"
        choice={state.completed}
        words={PAST_WORDS}
        onChange={(completed) => {
          set({ completed });
        }}
      />
      <Checks
        title="Created by"
        options={[
          ['owner', 'Owner'],
          ...[...agents].map(([key, name]): [string, string] => [`key ${key}`, name]),
          ['any', 'Any agent'],
          ['system', actorName({ kind: 'system' })],
        ]}
        chosen={creators}
        onChange={(chosen) => {
          set({
            owner: chosen.includes('owner'),
            anyAgent: chosen.includes('any'),
            agents: [...agents.keys()].filter((key) => chosen.includes(`key ${key}`)),
            system: chosen.includes('system'),
          });
        }}
      />
      <Select
        label="Claim"
        value={state.claim}
        options={{ '': 'Any', ...CLAIMS }}
        onChange={(claim) => {
          set({ claim });
        }}
      />
    </>
  );
}

export function ViewForm({
  view,
  scope,
  close,
  onDone,
}: {
  view?: ViewPage;
  scope?: ViewScope;
  close: () => void;
  onDone: (view: number) => void;
}): JSX.Element {
  // The page can load the view again while the owner writes. The form stays as it is.
  const [base] = useState(() => ({ view, state: toState(view, scope) }));
  const [state, setState] = useState(base.state);
  const projects = useQuery(queries.projects);
  const keys = useQuery(queries.keys);
  const [only] = state.projects;
  const isOne = state.scope === 'projects' && state.projects.length === 1 && only !== undefined;
  const project = useQuery({ ...queries.project(only ?? ''), enabled: isOne });
  const statuses = isOne ? (project.data?.statuses ?? []) : [];
  const { mutate, isPending, error } = useMutation({
    mutationFn: async (body: object) =>
      base.view === undefined
        ? ((await send('POST', '/api/views', body)) as { view: number }).view
        : send('PATCH', `/api/views/${base.view.view}`, body).then(() => base.view?.view ?? 0),
    onSuccess: onDone,
  });
  if (projects.data === undefined || keys.data === undefined) {
    return <Pending error={projects.error ?? keys.error} />;
  }
  const set = (change: Partial<State>): void => {
    setState((old) => ({ ...old, ...change }));
  };
  return (
    <form
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        const body = toBody(state, base.state, base.view);
        if (base.view !== undefined && Object.keys(body).length === 0) {
          close();
        } else {
          mutate(body);
        }
      }}
    >
      <Field
        label="Name"
        name="name"
        maxLength={100}
        value={state.name}
        onChange={({ target }) => {
          set({ name: target.value });
        }}
      />
      <Select
        label="Layout"
        value={state.layout}
        options={{ board: 'Board', list: 'List' }}
        onChange={(layout) => {
          set({ layout });
        }}
      />
      {state.layout === 'board' && (
        <Select
          label="Group by"
          value={state.group}
          options={GROUPS}
          onChange={(group) => {
            set({ group });
          }}
        />
      )}
      <ScopeFields state={state} set={set} data={projects.data} />
      <FilterFields
        state={state}
        set={set}
        statuses={statuses}
        projectName={isOne ? (project.data?.name ?? '') : ''}
        keys={keys.data.keys}
        view={base.view}
      />
      <Select
        label="Sort"
        value={state.sort}
        options={{ '': 'Default', ...SORTS }}
        onChange={(sort) => {
          set({ sort });
        }}
      />
      {state.sort !== '' && (
        <Select
          label="Direction"
          value={state.direction}
          options={{ asc: 'Ascending', desc: 'Descending' }}
          onChange={(direction) => {
            set({ direction: direction as State['direction'] });
          }}
        />
      )}
      <FormEnd
        label={base.view === undefined ? 'Create view' : 'Save'}
        error={error}
        isPending={isPending}
        onCancel={close}
      />
    </form>
  );
}
