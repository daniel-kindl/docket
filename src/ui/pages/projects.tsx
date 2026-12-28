import { useQuery } from '@tanstack/react-query';
import type { JSX } from 'react';
import { Link } from 'wouter';
import type { Project } from '../../shared/schemas.ts';
import { queries } from '../api.ts';
import { ActorLabel, DialogButton, Field, Pending, Ring, SendForm } from '../parts.tsx';
import '../projects.css';
import { NewProject, WorkspaceActions } from '../structure.tsx';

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
            <ActorLabel key={agent.name} actor={agent} />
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

export function ProjectsPage(): JSX.Element {
  const { data, error } = useQuery(queries.projects);
  return (
    <>
      <title>Projects · Docket</title>
      <header className="top">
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
        <NewProject workspaces={data?.workspaces ?? []} className="button main" />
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
        </>
      )}
    </>
  );
}
