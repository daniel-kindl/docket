// The page of one project (DESIGN.md): its tasks, its milestones and its settings.
import { keepPreviousData, useMutation, useQuery } from '@tanstack/react-query';
import { useState, type JSX } from 'react';
import { Link, useSearch } from 'wouter';
import type { ProjectPage as ProjectData } from '../../shared/schemas.ts';
import { ApiError, leave, queries, send, sortIn } from '../api.ts';
import '../head.css';
import { Icon } from '../icons.tsx';
import { ProjectMilestones } from '../milestones.tsx';
import { NewTask } from '../new-task.tsx';
import {
  ActorLabel,
  DialogButton,
  Field,
  FIRST_TASKS,
  FormEnd,
  OutsideLink,
  Pending,
  RelatedIdeas,
} from '../parts.tsx';
import '../projects.css';
import { TaskResults } from '../results.tsx';
import { ProjectStatuses } from '../statuses.tsx';
import { ArchiveButton, Deleted, DeleteForm } from '../structure.tsx';

const TABS = {
  tasks: { path: '', name: 'Tasks' },
  milestones: { path: '/milestones', name: 'Milestones' },
  settings: { path: '/settings', name: 'Settings' },
} as const;
type Tab = keyof typeof TABS;

function Head({ project, tab }: { project: ProjectData; tab: Tab }): JSX.Element {
  const { key, name, color, archived } = project;
  return (
    <>
      <title>{`${name} · Docket`}</title>
      <header className="top layouts">
        <span className="project-key" data-color={color}>
          {key}
        </span>
        <h1>{name}</h1>
        {archived && <span className="muted">Archived</span>}
        <div className="segments" role="group" aria-label="Page">
          {(Object.keys(TABS) as Tab[]).map((other) => (
            <Link
              key={other}
              href={`/projects/${key}${TABS[other].path}`}
              aria-current={other === tab ? 'true' : undefined}
            >
              {TABS[other].name}
            </Link>
          ))}
        </div>
        <Link href={`/projects/${key}/board`} className="button first">
          <Icon name="board" />
          Board
        </Link>
        <NewTask project={key} className="button main wide-only" />
      </header>
    </>
  );
}

function Tasks({ project }: { project: ProjectData }): JSX.Element {
  const [limit, setLimit] = useState(FIRST_TASKS);
  const { data, error } = useQuery({
    ...queries.tasksOf(project.key, limit, sortIn(useSearch())),
    // The list of before stays until the longer or newly sorted one is there.
    placeholderData: keepPreviousData,
  });
  return (
    <>
      {/* In the head of the phone, the name of the project needs the room. */}
      <NewTask project={project.key} className="button phone-only add-task" />
      {data === undefined ? (
        <Pending error={error} />
      ) : data.total === 0 ? (
        <p className="pending muted">No tasks</p>
      ) : (
        <div className="project-tasks">
          <TaskResults
            tasks={data.tasks}
            total={data.total}
            limit={limit}
            sort={data.sort}
            onMore={setLimit}
          />
        </div>
      )}
      {project.ideas.length > 0 && (
        <div className="about">
          <RelatedIdeas ideas={project.ideas} />
        </div>
      )}
    </>
  );
}

function AgentsComplete({ project }: { project: ProjectData }): JSX.Element {
  const { mutate, isPending, variables, error } = useMutation({
    mutationFn: async (allowed: boolean) =>
      send('PATCH', `/api/projects/${project.key}`, { agents_complete: allowed }),
  });
  return (
    <>
      <label className="check switch">
        <input
          type="checkbox"
          role="switch"
          checked={isPending ? variables : project.agents_complete}
          onChange={({ target }) => {
            if (!isPending) {
              mutate(target.checked);
            }
          }}
        />
        Agents complete tasks
      </label>
      {error !== null && (
        <p className="danger" role="alert">
          {error.message}
        </p>
      )}
    </>
  );
}

type Edits = Partial<Record<'name' | 'description' | 'repository' | 'position', string>>;

/** Sends only what the owner changed. The other fields follow the changes of the agents. */
function ProjectForm({ project }: { project: ProjectData }): JSX.Element {
  const { key, name, description, repository, position } = project;
  const [edits, setEdits] = useState<Edits>({});
  const stored = { name, description, repository: repository ?? '', position: String(position) };
  /** What a save sends now. In these fields, also the old text is a change. */
  const [sent, setSent] = useState<Edits>({});
  /** Only what differs, so that a field with its old text follows the agents again. */
  const changed = (now: Edits, during: Edits): Edits =>
    Object.fromEntries(
      Object.entries(now).filter(
        ([field, value]) => field in during || stored[field as keyof Edits] !== value,
      ),
    );
  const { mutate, isPending, isSuccess, error, reset } = useMutation({
    mutationFn: async (changes: Edits) => send('PATCH', `/api/projects/${key}`, changes),
    // What the owner wrote since then stays.
    onSuccess: (_, saved) => {
      setSent({});
      setEdits((now) =>
        Object.fromEntries(
          Object.entries(now).filter(([field, value]) => saved[field as keyof Edits] !== value),
        ),
      );
    },
    onError: () => {
      setSent({});
      setEdits((now) => changed(now, {}));
    },
  });
  const field = (
    of: keyof Edits,
  ): {
    name: string;
    value: string;
    onChange: (event: { target: { value: string } }) => void;
  } => ({
    name: of,
    value: edits[of] ?? stored[of],
    onChange: ({ target }) => {
      setEdits(changed({ ...edits, [of]: target.value }, sent));
      if (isSuccess) {
        reset();
      }
    },
  });
  return (
    <form
      className="project-form"
      aria-label="Project"
      onSubmit={(event) => {
        event.preventDefault();
        const changes = changed(edits, {});
        if (Object.keys(changes).length > 0) {
          setSent(changes);
          mutate(changes);
        }
      }}
    >
      <Field label="Name" maxLength={100} {...field('name')} />
      <Field label="Description" name="description">
        <textarea rows={4} maxLength={30_000} {...field('description')} />
      </Field>
      <Field
        label="Repository"
        required={false}
        placeholder="https://github.com/owner/repository"
        {...field('repository')}
      />
      <Field label="Place" type="number" min={1} {...field('position')} />
      <FormEnd label="Save" error={error} isPending={isPending} />
      <p className="muted" role="status">
        {isSuccess && Object.keys(edits).length === 0 && 'Saved'}
      </p>
    </form>
  );
}

function Settings({ project }: { project: ProjectData }): JSX.Element {
  const { key, workspace, repository, created_by, actions, statuses, deleted } = project;
  const path = `/api/projects/${key}`;
  return (
    <div className="panel">
      <div className="project-settings">
        <div className="facts muted">
          <span>{workspace.name}</span>
          <span className="fact">
            Created by <ActorLabel actor={created_by} />
          </span>
          {repository !== null && (
            <span className="address">
              <OutsideLink href={repository}>{repository.replace(/^https:\/\//, '')}</OutsideLink>
            </span>
          )}
        </div>
        <ProjectForm key={key} project={project} />
        <AgentsComplete project={project} />
        <ProjectStatuses project={key} statuses={statuses} />
        <Deleted entries={deleted} />
        <div className="buttons">
          <ArchiveButton path={path} archive={actions.includes('archive')} />
          {actions.includes('delete') && (
            <DialogButton label="Delete" title={`Delete ${key}`} className="button danger">
              {(close) => (
                <DeleteForm
                  path={path}
                  kind="project"
                  close={close}
                  onDone={() => {
                    leave(`/projects/${key}/settings`, '/projects');
                  }}
                />
              )}
            </DialogButton>
          )}
        </div>
      </div>
    </div>
  );
}

export function ProjectPage({
  projectKey,
  tab = 'tasks',
}: {
  projectKey: string;
  tab?: Tab;
}): JSX.Element {
  const { data, error } = useQuery(queries.project(projectKey));
  // A project that was deleted a moment ago is still in the memory of the page.
  if (data === undefined || (error instanceof ApiError && error.status === 404)) {
    return <Pending error={error} />;
  }
  return (
    <>
      <Head project={data} tab={tab} />
      {tab === 'tasks' && <Tasks key={data.key} project={data} />}
      {tab === 'milestones' && (
        <ProjectMilestones project={data.key} color={data.color} milestones={data.milestones} />
      )}
      {tab === 'settings' && <Settings project={data} />}
    </>
  );
}
