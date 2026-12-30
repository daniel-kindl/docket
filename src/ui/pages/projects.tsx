import { useQuery } from '@tanstack/react-query';
import type { JSX } from 'react';
import { Link, useSearch } from 'wouter';
import type { Project } from '../../shared/schemas.ts';
import { queries } from '../api.ts';
import { milestoneWhen } from '../format.ts';
import { useKeptFocus } from '../kept-focus.ts';
import { ActorLabel, DialogButton, Field, LaterError, Pending, SendForm } from '../parts.tsx';
import '../projects.css';
import { NewProject, WorkspaceActions } from '../structure.tsx';
import { Way } from '../way.tsx';

/** Without a task, the cell of a number is empty. */
function ProjectRow({ project }: { project: Project }): JSX.Element {
  const { key, name, waiting, ready, agents, next } = project;
  return (
    <tr>
      <th scope="row">
        <Link href={`/projects/${key}/board`}>{name}</Link>
      </th>
      <td className="goal muted">
        {next !== null && [next.name, milestoneWhen(next)].filter((part) => part !== '').join(', ')}
      </td>
      <td>
        {agents.map((agent) => (
          <ActorLabel key={agent.name} actor={agent} />
        ))}
      </td>
      <td>{waiting > 0 && waiting}</td>
      <td className="muted">{ready > 0 && ready}</td>
    </tr>
  );
}

function Projects({ name, projects }: { name: string; projects: Project[] }): JSX.Element {
  return (
    <table className="projects" aria-label={name}>
      <thead>
        <tr>
          <th scope="col">Project</th>
          <th scope="col" className="goal">
            Next milestone
          </th>
          <th scope="col">At work</th>
          <th scope="col">Needs you</th>
          <th scope="col">Ready</th>
        </tr>
      </thead>
      <tbody>
        {projects.map((project) => (
          <ProjectRow key={project.key} project={project} />
        ))}
      </tbody>
    </table>
  );
}

function toHeadline(total: number): string {
  return total === 0 ? 'No projects' : total === 1 ? '1 project' : `${total} projects`;
}

export function ProjectsPage(): JSX.Element {
  const { data, error } = useQuery(queries.projects);
  /** Only this one, from its link in the sidebar. */
  const opened = new URLSearchParams(useSearch()).get('workspace');
  const workspaces = (data?.workspaces ?? []).filter(
    ({ workspace }) => opened === null || opened === String(workspace),
  );
  const [only] = opened === null ? [] : workspaces;
  const { headingRef, onFocus } = useKeptFocus();
  return (
    <div className="parts" onFocus={onFocus}>
      <title>{`${only?.name ?? 'Projects'} · Docket`}</title>
      {only === undefined ? (
        <div className="way">
          <span className="here">Projects</span>
          <span className="space" />
          <DialogButton label="New workspace" title="New workspace">
            {(close) => (
              <SendForm
                path="/api/workspaces"
                label="Create workspace"
                onCancel={close}
                onDone={close}
              >
                <Field label="Name" name="name" maxLength={100} />
              </SendForm>
            )}
          </DialogButton>
          <NewProject workspaces={data?.workspaces ?? []} className="button" />
        </div>
      ) : (
        <Way steps={[{ name: 'Projects', href: '/projects' }]} here={only.name}>
          <span className="space" />
          <NewProject workspaces={[only]} className="button" />
        </Way>
      )}
      <header className="top">
        <h1 ref={headingRef} tabIndex={-1}>
          {only?.name ??
            (data === undefined || opened !== null ? 'Projects' : toHeadline(data.total))}
        </h1>
      </header>
      {data === undefined ? (
        <Pending error={error} />
      ) : (
        <div className="sections">
          <LaterError error={error} />
          {workspaces.length === 0 && opened !== null && (
            <p className="muted">There is no such workspace.</p>
          )}
          {workspaces.map((workspace) => {
            const projects = data.projects.filter(
              (project) => project.workspace === workspace.workspace,
            );
            return (
              <section key={workspace.workspace} className="workspace">
                <div className="heading">
                  {only === undefined ? (
                    <h2>
                      <Link href={`/projects?workspace=${workspace.workspace}`}>
                        {workspace.name}
                      </Link>
                    </h2>
                  ) : (
                    <h2 className="hidden-text">{workspace.name}</h2>
                  )}
                  <ActorLabel actor={workspace.created_by} />
                  <WorkspaceActions workspace={workspace} />
                </div>
                {projects.length === 0 ? (
                  <p className="muted">No projects</p>
                ) : (
                  <Projects name={workspace.name} projects={projects} />
                )}
              </section>
            );
          })}
        </div>
      )}
    </div>
  );
}
