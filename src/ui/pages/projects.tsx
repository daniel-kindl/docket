import { useMutation, useQuery } from '@tanstack/react-query';
import type { JSX } from 'react';
import { Link, useLocation } from 'wouter';
import type {
  Deletion,
  Project,
  ProjectPage as ProjectData,
  StructureAction,
  Workspace,
} from '../../shared/schemas.ts';
import { ApiError, leave, queries, send } from '../api.ts';
import { ChangeForm } from '../edit.tsx';
import {
  ActorLabel,
  DialogButton,
  Field,
  Markdown,
  OutsideLink,
  Pending,
  PriorityOptions,
  RelatedIdeas,
  SendForm,
  TaskList,
  Time,
} from '../parts.tsx';
import { Icon } from '../icons.tsx';
import { ProjectMilestones } from '../milestones.tsx';
import { ProjectStatuses } from '../statuses.tsx';

const DELETED_NAMES: Record<Deletion['kind'], string> = {
  task: 'Task',
  milestone: 'Milestone',
  project: 'Project',
  workspace: 'Workspace',
  view: 'View',
  idea: 'Idea',
  idea_file: 'File of an idea',
};

function Deleted({ entries }: { entries: Deletion[] }): JSX.Element | null {
  return entries.length === 0 ? null : (
    <section>
      <h2 className="group">Deleted</h2>
      <ul className="rows" aria-label="Deleted">
        {entries.map(({ number, kind, by, at }) => (
          <li key={number} className="row">
            <span className="wide">{DELETED_NAMES[kind]}</span>
            <ActorLabel actor={by} />
            <span className="muted">
              <Time at={at} />
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** Archives or restores a project or a workspace with one click. */
function ArchiveButton({
  path,
  archive,
  name,
}: {
  path: string;
  archive: boolean;
  name?: string;
}): JSX.Element {
  const { mutate, isPending, error } = useMutation({
    mutationFn: async () => send('PATCH', path, { archived: archive }),
  });
  const label = archive ? 'Archive' : 'Restore';
  return (
    <>
      <button
        type="button"
        className="button"
        aria-label={name === undefined ? undefined : `${label} ${name}`}
        disabled={isPending}
        onClick={() => {
          mutate();
        }}
      >
        {label}
      </button>
      {error !== null && (
        <span className="danger" role="alert">
          {error.message}
        </span>
      )}
    </>
  );
}

/** Asks first, and then deletes. */
function DeleteButton({
  path,
  kind,
  name,
  isNamed = false,
  onDone,
}: {
  path: string;
  kind: 'project' | 'workspace';
  name: string;
  /** Whether the button must say what it deletes. */
  isNamed?: boolean;
  onDone?: () => void;
}): JSX.Element {
  return (
    <DialogButton
      label="Delete"
      name={isNamed ? `Delete ${name}` : 'Delete'}
      title={`Delete ${name}`}
    >
      {(close) => (
        <SendForm
          method="DELETE"
          path={path}
          label={`Delete ${kind}`}
          tone="danger"
          cancelLabel="Back"
          onCancel={close}
          onDone={() => {
            close();
            onDone?.();
          }}
        />
      )}
    </DialogButton>
  );
}

function WorkspaceActions({ workspace }: { workspace: Workspace }): JSX.Element {
  const { name, position, actions } = workspace;
  const path = `/api/workspaces/${workspace.workspace}`;
  const has = (action: StructureAction): boolean => actions.includes(action);
  return (
    <>
      <DialogButton label="Edit" name={`Edit ${name}`} title={`Edit ${name}`}>
        {(close) => (
          <ChangeForm
            path={path}
            close={close}
            fields={[
              { name: 'name', label: 'Name', value: name, maxLength: 100 },
              { name: 'position', label: 'Place', value: String(position), type: 'number', min: 1 },
            ]}
          />
        )}
      </DialogButton>
      <ArchiveButton path={path} archive={has('archive')} name={name} />
      {has('delete') && <DeleteButton path={path} kind="workspace" name={name} isNamed />}
    </>
  );
}

function ProjectRow({ project }: { project: Project }): JSX.Element {
  return (
    <li>
      <Link href={`/projects/${project.key}`} className="row">
        <span className="muted id">{project.key}</span>
        <span className="strong wide">{project.name}</span>
        <span className="muted">{project.open_tasks} open</span>
      </Link>
    </li>
  );
}

function NewButtons({ workspaces }: { workspaces: Workspace[] }): JSX.Element {
  const [, navigate] = useLocation();
  return (
    <>
      <DialogButton label="New workspace" title="New workspace">
        {(close) => (
          <SendForm path="/api/workspaces" label="Create workspace" onCancel={close} onDone={close}>
            <Field label="Name" name="name" maxLength={100} />
          </SendForm>
        )}
      </DialogButton>
      <DialogButton label="New project" title="New project">
        {(close) => (
          <SendForm
            path="/api/projects"
            label="Create project"
            onCancel={close}
            onDone={(answer) => {
              navigate(`/projects/${(answer as { key: string }).key}`);
            }}
          >
            {workspaces.length > 1 && (
              <Field label="Workspace" name="workspace">
                <select name="workspace">
                  {workspaces.map(({ workspace, name }) => (
                    <option key={workspace} value={workspace}>
                      {name}
                    </option>
                  ))}
                </select>
              </Field>
            )}
            <Field label="Name" name="name" maxLength={100} />
            <Field label="Key" name="key" maxLength={10} placeholder="HARB" />
          </SendForm>
        )}
      </DialogButton>
    </>
  );
}

export function ProjectsPage(): JSX.Element {
  const { data, error } = useQuery(queries.projects);
  return (
    <>
      <title>Projects · Docket</title>
      <header className="top">
        <h1>Projects</h1>
        <span className="space" />
        <NewButtons workspaces={data?.workspaces ?? []} />
      </header>
      {data === undefined ? (
        <Pending error={error} />
      ) : (
        <>
          {data.workspaces.map((workspace) => {
            const projects = data.projects.filter(
              (project) => project.workspace === workspace.workspace,
            );
            return (
              <section key={workspace.workspace}>
                <div className="heading">
                  <h2>{workspace.name}</h2>
                  <ActorLabel actor={workspace.created_by} />
                  <WorkspaceActions workspace={workspace} />
                </div>
                {projects.length === 0 ? (
                  <p className="row muted">No projects</p>
                ) : (
                  <ul className="rows" aria-label={workspace.name}>
                    {projects.map((project) => (
                      <ProjectRow key={project.key} project={project} />
                    ))}
                  </ul>
                )}
              </section>
            );
          })}
          {data.archived.workspaces.length + data.archived.projects.length > 0 && (
            <section>
              <h2 className="group">Archived</h2>
              <ul className="rows" aria-label="Archived">
                {data.archived.workspaces.map((workspace) => (
                  <li key={workspace.workspace} className="row">
                    <span className="strong wide">{workspace.name}</span>
                    <ActorLabel actor={workspace.created_by} />
                    <WorkspaceActions workspace={workspace} />
                  </li>
                ))}
                {data.archived.projects.map((project) => (
                  <ProjectRow key={project.key} project={project} />
                ))}
              </ul>
            </section>
          )}
          <Deleted entries={data.deleted} />
        </>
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
      <label className="check">
        <input
          type="checkbox"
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

function ProjectActions({ project }: { project: ProjectData }): JSX.Element {
  const { key, name, repository, description, position, actions } = project;
  const path = `/api/projects/${key}`;
  return (
    <>
      <DialogButton label="Edit" title={`Edit ${key}`}>
        {(close) => (
          <ChangeForm
            path={path}
            close={close}
            fields={[
              { name: 'name', label: 'Name', value: name, maxLength: 100 },
              {
                name: 'repository',
                label: 'Repository',
                value: repository ?? '',
                required: false,
                placeholder: 'https://github.com/owner/repository',
              },
              {
                name: 'description',
                label: 'Description',
                value: description,
                maxLength: 30_000,
                isLong: true,
              },
              { name: 'position', label: 'Place', value: String(position), type: 'number', min: 1 },
            ]}
          />
        )}
      </DialogButton>
      <ArchiveButton path={path} archive={actions.includes('archive')} />
      {actions.includes('delete') && (
        <DeleteButton
          path={path}
          kind="project"
          name={key}
          onDone={() => {
            leave(`/projects/${key}`, '/projects');
          }}
        />
      )}
    </>
  );
}

/** The choice of a milestone in the form for a new task, when the project has one. */
function MilestoneChoice({ project }: { project: string }): JSX.Element | null {
  const milestones = useQuery(queries.project(project)).data?.milestones ?? [];
  return milestones.length === 0 ? null : (
    <Field label="Milestone" name="milestone">
      <select name="milestone">
        <option value="">None</option>
        {milestones.map(({ milestone, name }) => (
          <option key={milestone} value={milestone}>
            {name}
          </option>
        ))}
      </select>
    </Field>
  );
}

/** The form for a new task in this project. */
export function NewTask({
  project,
  className = 'button',
}: {
  project: string;
  className?: string;
}): JSX.Element {
  return (
    <DialogButton
      label={
        <>
          <Icon name="add" />
          New task
        </>
      }
      title="New task"
      className={className}
    >
      {(close) => (
        <SendForm path="/api/tasks" label="Create task" onCancel={close} onDone={close}>
          <input type="hidden" name="project" value={project} />
          <Field label="Title" name="title" maxLength={200} />
          <Field label="Description" name="description">
            <textarea name="description" rows={8} maxLength={10_000} />
          </Field>
          <div className="pair">
            <Field label="Priority" name="priority">
              <select name="priority" defaultValue="normal">
                <PriorityOptions />
              </select>
            </Field>
            <Field label="Due date" name="due" type="date" required={false} />
          </div>
          <MilestoneChoice project={project} />
        </SendForm>
      )}
    </DialogButton>
  );
}

export function ProjectPage({ projectKey }: { projectKey: string }): JSX.Element {
  const { data, error } = useQuery(queries.project(projectKey));
  // A project that was deleted a moment ago is still in the memory of the page.
  if (data === undefined || (error instanceof ApiError && error.status === 404)) {
    return <Pending error={error} />;
  }
  return (
    <>
      <title>{`${data.name} · Docket`}</title>
      <header className="top">
        <h1>{data.name}</h1>
        <span className="space" />
        <Link href={`/projects/${data.key}/board`} className="button">
          Board
        </Link>
        <NewTask project={data.key} />
        <ProjectActions project={data} />
      </header>
      <div className="about">
        <div className="facts muted">
          <span>{data.workspace.name}</span>
          {data.archived && <span className="strong">Archived</span>}
          {data.repository !== null && (
            <span className="address">
              <OutsideLink href={data.repository}>
                {data.repository.replace(/^https:\/\//, '')}
              </OutsideLink>
            </span>
          )}
        </div>
        {data.description !== '' && <Markdown text={data.description} />}
        <span className="fact muted">
          Created by <ActorLabel actor={data.created_by} />
        </span>
        <AgentsComplete project={data} />
      </div>
      {data.tasks.length === 0 ? (
        <p className="pending muted">No tasks</p>
      ) : (
        <TaskList tasks={data.tasks} />
      )}
      {data.ideas.length > 0 && (
        <div className="about">
          <RelatedIdeas ideas={data.ideas} />
        </div>
      )}
      <ProjectMilestones project={data.key} milestones={data.milestones} />
      <ProjectStatuses project={data.key} statuses={data.statuses} />
      <Deleted entries={data.deleted} />
    </>
  );
}
