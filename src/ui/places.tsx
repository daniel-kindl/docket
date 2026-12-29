// The projects by workspace and the saved views, in the sidebar and on the page More of the phone.
import { useQuery } from '@tanstack/react-query';
import { useId, type JSX, type ReactNode } from 'react';
import { Link, useLocation, useSearch } from 'wouter';
import type { Project } from '../shared/schemas.ts';
import { queries } from './api.ts';
import { actorName } from './format.ts';
import { ActorIcon } from './parts.tsx';

/** The project that the address belongs to, also as the first part of the ID of a task. */
function projectIn(path: string): string | undefined {
  const [, place, name = ''] = path.split('/');
  if (place === 'tasks') {
    return name.replace(/-\d+$/, '');
  }
  return place === 'projects' ? name : undefined;
}

export const needsYou = (count: number): string =>
  count === 1 ? '1 needs you' : `${count} need you`;

function ProjectLink({
  project,
  isCurrent,
}: {
  project: Project;
  isCurrent: boolean;
}): JSX.Element {
  const { key, name, waiting, agents } = project;
  const id = useId();
  const facts = [
    ...(waiting > 0 ? [needsYou(waiting)] : []),
    ...agents.map((agent) => `${actorName(agent)} at work`),
  ];
  return (
    <Link
      href={`/projects/${key}/board`}
      aria-current={isCurrent ? 'true' : undefined}
      aria-describedby={facts.length === 0 ? undefined : id}
    >
      <span className="cut">{name}</span>
      {facts.length > 0 && (
        <>
          <span className="nav-marks" aria-hidden="true">
            {agents.map((agent) => (
              <ActorIcon key={agent.name} actor={agent} />
            ))}
            {waiting > 0 && waiting}
          </span>
          <span id={id} hidden>
            {facts.join(', ')}
          </span>
        </>
      )}
    </Link>
  );
}

/** The projects of each workspace. The name of the workspace leads to all that it has. */
export function Projects(): JSX.Element | null {
  const [path] = useLocation();
  const { data } = useQuery(queries.projects);
  const opened = new URLSearchParams(useSearch()).get('workspace');
  const current = projectIn(path);
  return data === undefined ? null : (
    <>
      {data.workspaces.map(({ workspace, name }) => (
        <section key={workspace}>
          <h2>
            <Link
              href={`/projects?workspace=${workspace}`}
              aria-current={
                path === '/projects' && opened === String(workspace) ? 'page' : undefined
              }
            >
              {name}
            </Link>
          </h2>
          {data.projects
            .filter((project) => project.workspace === workspace)
            .map((project) => (
              <ProjectLink
                key={project.key}
                project={project}
                isCurrent={project.key === current}
              />
            ))}
        </section>
      ))}
    </>
  );
}

export function SavedViews({ children }: { children?: ReactNode }): JSX.Element | null {
  const [path] = useLocation();
  const { data } = useQuery(queries.projects);
  return data === undefined || (data.views.length === 0 && children === undefined) ? null : (
    <section>
      <h2>Views</h2>
      {data.views.map(({ view, name }) => (
        <Link
          key={view}
          href={`/views/${view}`}
          aria-current={path === `/views/${view}` ? 'page' : undefined}
        >
          <span className="cut">{name}</span>
        </Link>
      ))}
      {children}
    </section>
  );
}
