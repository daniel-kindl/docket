import { useMutation, useQuery } from '@tanstack/react-query';
import type { JSX } from 'react';
import { Link, useLocation } from 'wouter';
import type { Project, Workspace } from '../../shared/schemas.ts';
import { queries, send } from '../api.ts';
import { MoreActions, type MenuItem } from '../decision.tsx';
import { ChangeForm } from '../edit.tsx';
import { Icon } from '../icons.tsx';
import { ActorIcon, ActorLabel, DialogButton, Field, Pending, Ring, SendForm } from '../parts.tsx';
import '../projects.css';
import { ArchiveButton, Deleted, DeleteForm } from '../structure.tsx';

/** What the owner can do with a workspace. One that is archived has its next step as a button. */
function WorkspaceActions({ workspace }: { workspace: Workspace }): JSX.Element {
  const { name, position, actions } = workspace;
  const path = `/api/workspaces/${workspace.workspace}`;
  const { mutate, error } = useMutation({
    mutationFn: async () => send('PATCH', path, { archived: true }),
  });
  const items: MenuItem[] = [
    {
      label: 'Edit',
      title: `Edit ${name}`,
      dialog: (close) => (
        <ChangeForm
          path={path}
          close={close}
          fields={[
            { name: 'name', label: 'Name', value: name, maxLength: 100 },
            { name: 'position', label: 'Place', value: String(position), type: 'number', min: 1 },
          ]}
        />
      ),
    },
    ...(actions.includes('archive')
      ? [
          {
            label: 'Archive',
            onSelect: () => {
              mutate();
            },
          },
        ]
      : []),
    ...(actions.includes('delete')
      ? [
          {
            label: 'Delete',
            title: `Delete ${name}`,
            dialog: (close: () => void) => (
              <DeleteForm path={path} kind="workspace" close={close} />
            ),
          },
        ]
      : []),
  ];
  return (
    <>
      {error !== null && (
        <span className="danger" role="alert">
          {error.message}
        </span>
      )}
      {actions.includes('restore') && <ArchiveButton path={path} archive={false} name={name} />}
      <MoreActions name={`Actions of ${name}`} items={items} />
    </>
  );
}

function ProjectCard({ project }: { project: Project }): JSX.Element {
  const { key, name, color, open_tasks, waiting, agents, next } = project;
  return (
    <li>
      <Link href={`/projects/${key}`} className="project-card" data-color={color}>
        <span className="project-key">{key}</span>
        <h3>{name}</h3>
        <span className="facts muted">
          {waiting > 0 && (
            <span className="attention">
              {waiting === 1 ? '1 needs you' : `${waiting} need you`}
            </span>
          )}
          <span>{open_tasks} open</span>
          {agents.map((agent) => (
            <ActorIcon key={agent.name} actor={agent} />
          ))}
        </span>
        {next !== null && (
          <span className="next-goal">
            <Ring {...next.progress} />
            <span>
              <span className="strong">{next.name}</span>
              <span className="muted">
                {next.progress.completed} of {next.progress.total}
              </span>
            </span>
          </span>
        )}
      </Link>
    </li>
  );
}

function ProjectRow({ project }: { project: Project }): JSX.Element {
  return (
    <li>
      <Link href={`/projects/${project.key}`} className="row">
        <span className="dot" data-color={project.color} />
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
      <DialogButton
        label={
          <>
            <Icon name="add" />
            New project
          </>
        }
        title="New project"
        className="button main"
      >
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
                  <p className="none muted">No projects</p>
                ) : (
                  <ul className="project-cards" aria-label={workspace.name}>
                    {projects.map((project) => (
                      <ProjectCard key={project.key} project={project} />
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
