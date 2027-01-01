// The projects by workspace, in the sidebar and on the page More of the phone.
import { useQuery } from '@tanstack/react-query';
import { useId, type JSX } from 'react';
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

function ProjectLink({
  project,
  isCurrent,
}: {
  project: Project;
  isCurrent: boolean;
}): JSX.Element {
  const { key, name, agents } = project;
  const id = useId();
  const facts = agents.map((agent) => `${actorName(agent)} at work`);
  return (
    <Link
      href={`/projects/${key}`}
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
