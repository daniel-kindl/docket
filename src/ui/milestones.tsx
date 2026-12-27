import { useMutation, useQuery } from '@tanstack/react-query';
import { useEffect, useRef, useState, type JSX, type ReactNode, type RefObject } from 'react';
import type { ProjectList, ProjectMilestone } from '../shared/schemas.ts';
import { queries, send } from './api.ts';
import { HORIZON_NAMES, milestoneWhen } from './format.ts';
import { Icon } from './icons.tsx';
import { ActorLabel, DialogButton, Field, FormEnd, Markdown, SendForm } from './parts.tsx';

interface Fields {
  name: string;
  description: string;
  /** Empty for a target date. */
  horizon: string;
  target: string;
}

const EMPTY: Fields = { name: '', description: '', horizon: '', target: '' };

function toFields({ name, description, horizon, target }: ProjectMilestone): Fields {
  return { name, description, horizon: horizon ?? '', target: target ?? '' };
}

/** A date and a horizon replace each other, so only the chosen one is sent. */
function when({ horizon, target }: Fields): object {
  return horizon === '' ? { target } : { horizon };
}

/** Adds a milestone, or changes one. A change sends only the fields that the owner changed. */
function MilestoneForm({
  path,
  milestone,
  projects,
  close,
}: {
  path: string;
  milestone?: ProjectMilestone;
  /** The choice of its project, which decides the path. */
  projects?: ReactNode;
  close: () => void;
}): JSX.Element {
  // The page can load again while the owner writes. The form stays as it is.
  const [base] = useState(() => (milestone === undefined ? EMPTY : toFields(milestone)));
  const [fields, setFields] = useState(base);
  const isNew = milestone === undefined;
  const { mutate, isPending, error } = useMutation({
    mutationFn: async (body: object) => send(isNew ? 'POST' : 'PATCH', path, body),
    onSuccess: close,
  });
  const field = (
    name: keyof Fields,
  ): {
    name: string;
    value: string;
    onChange: (event: { target: { value: string } }) => void;
  } => ({
    name,
    value: fields[name],
    onChange: ({ target }) => {
      setFields({ ...fields, [name]: target.value });
    },
  });
  const save = (): void => {
    const { name, description } = fields;
    if (isNew) {
      mutate({ name, description, ...when(fields) });
      return;
    }
    const isMoved = fields.horizon !== base.horizon || fields.target !== base.target;
    const changes = {
      ...(name === base.name ? {} : { name }),
      ...(description === base.description ? {} : { description }),
      ...(isMoved ? when(fields) : {}),
    };
    if (Object.keys(changes).length === 0) {
      close();
    } else {
      mutate(changes);
    }
  };
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        save();
      }}
    >
      <Field label="Name" maxLength={100} {...field('name')} />
      {projects}
      <Field label="Description" name="description">
        <textarea rows={8} maxLength={30_000} {...field('description')} />
      </Field>
      <div className="pair">
        <Field label="When" name="horizon">
          {/* The label around it holds the options too, so the name is given. */}
          <select aria-label="When" {...field('horizon')}>
            <option value="">Target date</option>
            {Object.entries(HORIZON_NAMES).map(([horizon, label]) => (
              <option key={horizon} value={horizon}>
                {label}
              </option>
            ))}
          </select>
        </Field>
        {fields.horizon === '' && <Field label="Target date" type="date" {...field('target')} />}
      </div>
      <FormEnd
        label={isNew ? 'Add milestone' : 'Save'}
        error={error}
        isPending={isPending}
        onCancel={close}
      />
    </form>
  );
}

const pathOf = (project: string): string => `/api/projects/${project}/milestones`;

/** Adds a milestone to a project that the owner chooses. */
function PlanForm({ data, close }: { data: ProjectList; close: () => void }): JSX.Element {
  const [project, setProject] = useState(data.last_used ?? data.projects[0]?.key ?? '');
  return (
    <MilestoneForm
      path={pathOf(project)}
      close={close}
      projects={
        <Field label="Project" name="project">
          <select
            name="project"
            value={project}
            onChange={({ target }) => {
              setProject(target.value);
            }}
          >
            {data.projects.map(({ key, name }) => (
              <option key={key} value={key}>
                {name}
              </option>
            ))}
          </select>
        </Field>
      }
    />
  );
}

/** The button of the plan. Without a project, there is nothing to add a milestone to. */
export function NewMilestone(): JSX.Element | null {
  const { data } = useQuery(queries.projects);
  return data === undefined || data.projects.length === 0 ? null : (
    <DialogButton
      label={
        <>
          <Icon name="add" />
          New milestone
        </>
      }
      title="New milestone"
      className="button first"
    >
      {(close) => <PlanForm data={data} close={close} />}
    </DialogButton>
  );
}

/** Marks a milestone as reached, or opens it again. */
function StateButton({
  path,
  milestone,
}: {
  path: string;
  milestone: ProjectMilestone;
}): JSX.Element {
  const isReached = milestone.state === 'reached';
  const { mutate, isPending, error } = useMutation({
    mutationFn: async () => send('PATCH', path, { state: isReached ? 'open' : 'reached' }),
  });
  const { name } = milestone;
  return (
    <>
      <button
        type="button"
        className="button"
        aria-label={isReached ? `Reopen ${name}` : `Mark reached ${name}`}
        disabled={isPending}
        onClick={() => {
          mutate();
        }}
      >
        {isReached ? 'Reopen' : 'Mark reached'}
      </button>
      {error !== null && (
        <span className="danger" role="alert">
          {error.message}
        </span>
      )}
    </>
  );
}

/** What the router sends when the address changes, also to the same one, and the browser. */
const MOVES = ['pushState', 'replaceState', 'popstate'];

/** A link from the search names a row. It gets the focus, also when the page was open before. */
function useNamed(rowRef: RefObject<HTMLElement | null>, id: string): void {
  useEffect(() => {
    let dialog: Element | null = null;
    const show = (): void => {
      dialog?.removeEventListener('close', show);
      // An open dialog, such as the search, keeps the focus, and gives it back when it closes.
      dialog = document.querySelector('dialog[open]');
      if (dialog !== null) {
        dialog.addEventListener('close', show);
      } else if (window.location.hash === `#${id}`) {
        rowRef.current?.focus();
        rowRef.current?.scrollIntoView({ block: 'center' });
      }
    };
    show();
    for (const move of MOVES) {
      window.addEventListener(move, show);
    }
    return () => {
      dialog?.removeEventListener('close', show);
      for (const move of MOVES) {
        window.removeEventListener(move, show);
      }
    };
  }, [rowRef, id]);
}

function MilestoneRow({
  path,
  milestone,
}: {
  path: string;
  milestone: ProjectMilestone;
}): JSX.Element {
  const { name, description, state, progress, actions } = milestone;
  const own = `${path}/${milestone.milestone}`;
  const id = `milestone-${milestone.milestone}`;
  const rowRef = useRef<HTMLLIElement>(null);
  useNamed(rowRef, id);
  return (
    <li ref={rowRef} id={id} tabIndex={-1} className="row status goal">
      <span className="strong wide">{name}</span>
      {state === 'reached' && <span className="muted">Reached</span>}
      <span className="muted">{milestoneWhen(milestone)}</span>
      <span className="progress">
        <progress
          value={progress.completed}
          max={Math.max(progress.total, 1)}
          aria-label={`Progress of ${name}`}
        />
        {progress.completed} of {progress.total}
      </span>
      <ActorLabel actor={milestone.created_by} />
      <DialogButton label="Edit" name={`Edit milestone ${name}`} title={`Edit milestone ${name}`}>
        {(close) => <MilestoneForm path={own} milestone={milestone} close={close} />}
      </DialogButton>
      <StateButton path={own} milestone={milestone} />
      {actions.includes('delete') && (
        <DialogButton label="Delete" name={`Delete ${name}`} title={`Delete ${name}`}>
          {(close) => (
            <SendForm
              method="DELETE"
              path={own}
              label="Delete milestone"
              tone="danger"
              cancelLabel="Back"
              onCancel={close}
              onDone={close}
            />
          )}
        </DialogButton>
      )}
      {description !== '' && (
        <div className="about-goal">
          <Markdown text={description} />
        </div>
      )}
    </li>
  );
}

/** The milestones of a project, in the order that the server gives. */
export function ProjectMilestones({
  project,
  milestones,
}: {
  project: string;
  milestones: ProjectMilestone[];
}): JSX.Element {
  const path = pathOf(project);
  return (
    <section aria-label="Milestones">
      <div className="heading">
        <h2>Milestones</h2>
        <DialogButton label="New milestone" title="New milestone">
          {(close) => <MilestoneForm path={path} close={close} />}
        </DialogButton>
      </div>
      <ul className="rows">
        {milestones.map((milestone) => (
          <MilestoneRow key={milestone.milestone} path={path} milestone={milestone} />
        ))}
      </ul>
    </section>
  );
}
