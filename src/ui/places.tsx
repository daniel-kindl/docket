// The projects by workspace, in the sidebar and on the page More of the phone.
import { useQuery } from '@tanstack/react-query';
import { useId, type JSX } from 'react';
import { Link, useLocation, useSearch } from 'wouter';
import type { Project } from '../shared/schemas.ts';
import { queries } from './api.ts';
import { StatusCircle } from './icons.tsx';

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
  const { key, name, doing } = project;
  const id = useId();
  return (
    <Link
      href={`/projects/${key}`}
      aria-current={isCurrent ? 'true' : undefined}
      aria-describedby={doing === 0 ? undefined : id}
    >
      <span className="cut">{name}</span>
      {doing > 0 && (
        <>
          <StatusCircle of="doing" />
          <span id={id} hidden>
            In progress
          </span>
        </>
      )}
    </Link>
  );
}

/**
 * The projects, in the groups of their workspaces when there are several. The name of a workspace
 * leads to all that it has.
 */
export function Projects(): JSX.Element | null {
  const [path] = useLocation();
  const { data } = useQuery(queries.projects);
  const opened = new URLSearchParams(useSearch()).get('workspace');
  const current = projectIn(path);
  if (data === undefined) {
    return null;
  }
  const { workspaces, projects } = data;
  const hasGroups = workspaces.length > 1;
  const isAll = path === '/projects' && (opened === null || !hasGroups);
  const links = (some: Project[]): JSX.Element[] =>
    some.map((project) => (
      <ProjectLink key={project.key} project={project} isCurrent={project.key === current} />
    ));
  return (
    <>
      <section>
        <h2>
          <Link href="/projects" aria-current={isAll ? 'page' : undefined}>
            Projects
          </Link>
        </h2>
        {!hasGroups && links(projects)}
      </section>
      {hasGroups &&
        workspaces.map(({ workspace, name }) => (
          <section key={workspace}>
            <h3>
              <Link
                href={`/projects?workspace=${workspace}`}
                aria-current={
                  path === '/projects' && opened === String(workspace) ? 'page' : undefined
                }
              >
                {name}
              </Link>
            </h3>
            {links(projects.filter((project) => project.workspace === workspace))}
          </section>
        ))}
    </>
  );
}
