// The form of a saved view. It sends the fields as they are, and the server says what is wrong.
// An edit sends only what the owner changed, so that each other part stays.
import { useMutation, useQuery } from '@tanstack/react-query';
import { useState, type JSX } from 'react';
import type {
  Key,
  Priority,
  ProjectList,
  ProjectMilestone,
  ProjectStatus,
  ViewFilter,
  ViewPage,
} from '../shared/schemas.ts';
import { queries, send } from './api.ts';
import {
  actorName,
  CLAIM_NAMES,
  DAYS,
  DUE_WORDS,
  GROUP_NAMES,
  PRIORITY_NAMES,
  SORT_NAMES,
  CATEGORY_NAMES,
} from './format.ts';
import { FieldArea, Form } from './form.tsx';
import { Field, FormEnd, Pending } from './parts.tsx';

const { tomorrow: _, next_week: __, next_month: ___, ...PAST_WORDS } = DAYS;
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
  categories: (keyof typeof CATEGORY_NAMES)[];
  priorities: Priority[];
  statuses: number[];
  /** The filter names statuses that are all deleted, so it selects nothing. */
  deletedStatus: boolean;
  milestones: number[];
  noMilestone: boolean;
  /** As for the statuses: the filter names milestones that are all deleted. */
  deletedMilestone: boolean;
  labels: string;
  due: DayChoice;
  completed: DayChoice;
  owner: boolean;
  anyAgent: boolean;
  /** The numbers of their keys. A key keeps its number, and another one can take its name. */
  agents: number[];
  system: boolean;
  claim: string;
  /** The form does not show it, and keeps it. */
  forOwner: boolean | undefined;
  sort: string;
  direction: 'asc' | 'desc';
}

function toChoice(value: ViewFilter['due']): DayChoice {
  if (value === undefined || typeof value === 'string') {
    return { word: value ?? '', from: '', to: '' };
  }
  return { word: BETWEEN, from: value.from ?? '', to: value.to ?? '' };
}

function toState(view: ViewPage | undefined): State {
  const scope = view?.scope ?? 'all';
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
    milestones: (filter.milestones ?? []).filter((choice) => choice !== 'none'),
    noMilestone: filter.milestones?.includes('none') === true,
    deletedMilestone: filter.milestones?.length === 0,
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
    forOwner: filter.for_owner,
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

function milestonesOf({
  milestones,
  noMilestone,
  deletedMilestone,
}: State): (number | 'none')[] | undefined {
  const choices: (number | 'none')[] = noMilestone ? [...milestones, 'none'] : milestones;
  if (choices.length > 0) {
    return choices;
  }
  return deletedMilestone ? [] : undefined;
}

function filterOf(state: State): object {
  const creators = [
    ...(state.owner ? [{ kind: 'owner' }] : []),
    ...state.agents.map((key) => ({ kind: 'agent', key })),
    ...(state.anyAgent ? [{ kind: 'agent' }] : []),
    ...(state.system ? [{ kind: 'system' }] : []),
  ];
  const statuses = statusesOf(state);
  const milestones = milestonesOf(state);
  return {
    text: state.text,
    ...list('categories', state.categories),
    ...list('priorities', state.priorities),
    ...(statuses === undefined ? {} : { statuses }),
    ...(milestones === undefined ? {} : { milestones }),
    labels: state.labels,
    due: dayOf(state.due),
    completed: dayOf(state.completed),
    ...list('created_by', creators),
    claim: state.claim,
    ...(state.forOwner === undefined ? {} : { for_owner: state.forOwner }),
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
  name,
  fills,
  options,
  chosen,
  onChange,
}: {
  title: string;
  /** The field of the request that has the choices. */
  name?: string;
  /** The field that these boxes are a part of, when they have none of their own. */
  fills?: string;
  options: [Value, string][];
  chosen: Value[];
  onChange: (chosen: Value[]) => void;
}): JSX.Element {
  const checks = (
    <div className="checks">
      {options.map(([value, label]) => (
        <label key={value} className="check">
          <input
            type="checkbox"
            name={name}
            data-fills={fills}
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
  );
  return (
    <fieldset>
      <legend>{title}</legend>
      {name === undefined ? checks : <FieldArea name={name}>{checks}</FieldArea>}
    </fieldset>
  );
}

function Select({
  label,
  name,
  value,
  options,
  onChange,
}: {
  label: string;
  /** The field of the request that has the choice. */
  name: string;
  value: string;
  options: Record<string, string>;
  onChange: (value: string) => void;
}): JSX.Element {
  return (
    <Field label={label} name={name}>
      <select
        aria-label={label}
        name={name}
        value={value}
        onChange={({ target }) => {
          onChange(target.value);
        }}
      >
        {Object.entries(options).map(([option, text]) => (
          <option key={option} value={option}>
            {text}
          </option>
        ))}
      </select>
    </Field>
  );
}

function DayFields({
  label,
  name,
  choice,
  words,
  onChange,
}: {
  label: string;
  name: string;
  choice: DayChoice;
  words: Record<string, string>;
  onChange: (choice: DayChoice) => void;
}): JSX.Element {
  const date = (end: 'from' | 'to'): JSX.Element => (
    <Field
      label={`${label} ${end}`}
      name={`${name}.${end}`}
      data-fills={name}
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
        name={name}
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
        name="scope"
        value={state.scope}
        options={{ all: 'All projects', workspaces: 'Workspaces', projects: 'Projects' }}
        onChange={(scope) => {
          set({ scope: scope as State['scope'] });
        }}
      />
      {state.scope === 'workspaces' && (
        <Checks
          title="Workspaces"
          fills="scope"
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
          fills="scope"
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

interface Named {
  number: number;
  name: string;
}

/**
 * The things of the one project of the scope, and those that the filter has from other places,
 * which the owner can only remove. A deleted one stays as a box, so the view does not widen.
 */
function NamedChecks({
  title,
  name,
  own,
  projectName,
  filtered,
  before,
  chosen,
  deleted,
  hasDeleted,
  isDeleted,
  without,
  onChange,
}: {
  title: string;
  name: string;
  own: Named[];
  projectName: string;
  /** The ones of the filter, with their projects. */
  filtered: (Named & { project: string })[];
  /** The numbers that the stored filter has. */
  before: number[] | undefined;
  chosen: number[];
  deleted: string;
  /** The stored filter has only things that are deleted. */
  hasDeleted: boolean;
  isDeleted: boolean;
  /** The box for the tasks without one, when there is such a choice. */
  without?: { label: string; isChecked: boolean };
  onChange: (chosen: number[], isDeleted: boolean, isWithout: boolean) => void;
}): JSX.Element | null {
  // The names of the things that were in the filter or that the owner checked.
  const [names, setNames] = useState(
    () => new Map(filtered.map(({ number, name, project }) => [number, `${project}: ${name}`])),
  );
  const owned = new Set(own.map(({ number }) => number));
  const others = [...new Set([...(before ?? []), ...chosen])].filter(
    (number) => !owned.has(number),
  );
  const options: [number | string, string][] = [
    ...own.map(({ number, name }): [number, string] => [number, name]),
    ...others.map((number): [number, string] => [number, names.get(number) ?? '']),
    ...(without === undefined ? [] : [['without', without.label] satisfies [string, string]]),
    ...(hasDeleted ? [['deleted', deleted] satisfies [string, string]] : []),
  ];
  if (options.length === 0) {
    return null;
  }
  return (
    <Checks
      title={title}
      name={name}
      options={options}
      chosen={[
        ...chosen,
        ...(without?.isChecked === true ? ['without'] : []),
        ...(isDeleted ? ['deleted'] : []),
      ]}
      onChange={(values) => {
        const numbers = values.filter((value) => typeof value === 'number');
        setNames((old) => {
          const added = own
            .filter(({ number }) => numbers.includes(number))
            .map(({ number, name }): [number, string] => [number, `${projectName}: ${name}`]);
          return new Map([...old, ...added]);
        });
        onChange(numbers, values.includes('deleted'), values.includes('without'));
      }}
    />
  );
}

function FilterFields({
  state,
  set,
  statuses,
  milestones,
  projectName,
  keys,
  view,
}: Omit<FieldsProps, 'data'> & {
  statuses: ProjectStatus[];
  milestones: ProjectMilestone[];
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
        name="categories"
        options={Object.entries(CATEGORY_NAMES) as [keyof typeof CATEGORY_NAMES, string][]}
        chosen={state.categories}
        onChange={(categories) => {
          set({ categories });
        }}
      />
      <NamedChecks
        title="Status"
        name="statuses"
        own={statuses.map(({ status, name }) => ({ number: status, name }))}
        projectName={projectName}
        filtered={(view?.filter_statuses ?? []).map(({ status, name, project }) => ({
          number: status,
          name,
          project,
        }))}
        before={view?.filter.statuses}
        chosen={state.statuses}
        deleted="Deleted status"
        hasDeleted={view?.filter.statuses?.length === 0}
        isDeleted={state.deletedStatus}
        onChange={(chosen, deletedStatus) => {
          set({ statuses: chosen, deletedStatus });
        }}
      />
      <Checks
        title="Priority"
        name="priorities"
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
      <NamedChecks
        title="Milestone"
        name="milestones"
        own={milestones.map(({ milestone, name }) => ({ number: milestone, name }))}
        projectName={projectName}
        filtered={(view?.filter_milestones ?? []).map(({ milestone, name, project }) => ({
          number: milestone,
          name,
          project,
        }))}
        before={view?.filter.milestones?.filter((choice) => choice !== 'none')}
        chosen={state.milestones}
        deleted="Deleted milestone"
        hasDeleted={view?.filter.milestones?.length === 0}
        isDeleted={state.deletedMilestone}
        without={{ label: 'No milestone', isChecked: state.noMilestone }}
        onChange={(chosen, deletedMilestone, noMilestone) => {
          set({ milestones: chosen, deletedMilestone, noMilestone });
        }}
      />
      <DayFields
        label="Due"
        name="due"
        choice={state.due}
        words={DUE_WORDS}
        onChange={(due) => {
          set({ due });
        }}
      />
      <DayFields
        label="Completed"
        name="completed"
        choice={state.completed}
        words={PAST_WORDS}
        onChange={(completed) => {
          set({ completed });
        }}
      />
      <Checks
        title="Created by"
        name="created_by"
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
        name="claim"
        value={state.claim}
        options={{ '': 'Any', ...CLAIM_NAMES }}
        onChange={(claim) => {
          set({ claim });
        }}
      />
    </>
  );
}

export function ViewForm({
  view,
  close,
  onDone,
}: {
  view?: ViewPage;
  close: () => void;
  onDone: (view: number) => void;
}): JSX.Element {
  // The page can load the view again while the owner writes. The form stays as it is.
  const [base] = useState(() => ({ view, state: toState(view) }));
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
  });
  if (projects.data === undefined || keys.data === undefined) {
    return <Pending error={projects.error ?? keys.error} />;
  }
  const set = (change: Partial<State>): void => {
    setState((old) => ({ ...old, ...change }));
  };
  return (
    <Form
      error={error}
      isPending={isPending}
      onSend={() => {
        const body = toBody(state, base.state, base.view);
        if (base.view !== undefined && Object.keys(body).length === 0) {
          close();
        } else {
          // This does not run when the owner closed this form, so another page stays.
          mutate(body, { onSuccess: onDone });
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
        name="layout"
        value={state.layout}
        options={{ board: 'Board', list: 'List', calendar: 'Calendar', roadmap: 'Roadmap' }}
        onChange={(layout) => {
          set({ layout });
        }}
      />
      {(state.layout === 'board' || state.layout === 'list') && (
        <Select
          label="Group by"
          name="group"
          value={state.group}
          options={{ ...GROUP_NAMES, '': state.layout === 'board' ? 'Status' : 'Nothing' }}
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
        milestones={isOne ? (project.data?.milestones ?? []) : []}
        projectName={isOne ? (project.data?.name ?? '') : ''}
        keys={keys.data.keys}
        view={base.view}
      />
      <Select
        label="Sort"
        name="sort"
        value={state.sort}
        options={{ '': 'Default', ...SORT_NAMES }}
        onChange={(sort) => {
          set({ sort });
        }}
      />
      {state.sort !== '' && (
        <Select
          label="Direction"
          name="direction"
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
    </Form>
  );
}
