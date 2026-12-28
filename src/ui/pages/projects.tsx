import { useQuery } from '@tanstack/react-query';
import type { JSX } from 'react';
import { Link } from 'wouter';
import type { Project } from '../../shared/schemas.ts';
import { queries } from '../api.ts';
import { milestoneWhen } from '../format.ts';
import '../head.css';
import { ActorLabel, DialogButton, Field, Pending, PlainText, SendForm } from '../parts.tsx';
import '../projects.css';
import { AgentLabel, NewProject, WorkspaceActions } from '../structure.tsx';

function ProjectRow({ project }: { project: Project }): JSX.Element {
  const { key, name, description, open_tasks, waiting, agents, next } = project;
  return (
    <li>
      <Link href={`/projects/${key}`} className="project-row">
        <span className="project-text">
          <span className="project-name">{name}</span>
          <PlainText text={description} />
          {waiting + agents.length > 0 && (
            <span className="facts muted">
              {waiting > 0 && (
                <span className="needs-you">
                  {waiting === 1 ? '1 needs you' : `${waiting} need you`}
                </span>
              )}
              {agents.map((agent) => (
                <ActorLabel key={agent.name} actor={agent} />
              ))}
            </span>
          )}
        </span>
        <span className="project-goal muted">
          {next !== null &&
            [next.name, milestoneWhen(next)].filter((part) => part !== '').join(', ')}
        </span>
        <span className="muted">{open_tasks === 0 ? 'No open tasks' : `${open_tasks} open`}</span>
      </Link>
    </li>
  );
}

export function ProjectsPage(): JSX.Element {
  const { data, error } = useQuery(queries.projects);
  return (
    <>
      <title>Projects · Docket</title>
      <header className="top narrow">
        <h1>Projects</h1>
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
      </header>
      {data === undefined ? (
        <Pending error={error} />
      ) : (
        <div className="sections">
          {data.workspaces.map((workspace) => {
            const projects = data.projects.filter(
              (project) => project.workspace === workspace.workspace,
            );
            return (
              <section key={workspace.workspace} className="workspace">
                <div className="heading">
                  <h2>{workspace.name}</h2>
                  <AgentLabel actor={workspace.created_by} />
                  <WorkspaceActions workspace={workspace} />
                </div>
                {projects.length === 0 ? (
                  <p className="muted">No projects</p>
                ) : (
                  <ul aria-label={workspace.name}>
                    {projects.map((project) => (
                      <ProjectRow key={project.key} project={project} />
                    ))}
                  </ul>
                )}
              </section>
            );
          })}
        </div>
      )}
    </>
  );
}
