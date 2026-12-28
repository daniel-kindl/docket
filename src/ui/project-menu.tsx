// The boards of the projects and the saved views, in the head of the board.
import { useQuery } from '@tanstack/react-query';
import { Fragment, type JSX } from 'react';
import { Link, useLocation } from 'wouter';
import type { ProjectList } from '../shared/schemas.ts';
import { queries } from './api.ts';
import { keepInPage, usePopup } from './popup.tsx';
import { NewProject } from './structure.tsx';
import { ViewButton } from './view-button.tsx';

/** The saved views, and the way to a new one. */
export function Views({
  views,
  current,
  onOpen,
}: {
  views: ProjectList['views'];
  current?: number | undefined;
  /** Also when the page shows the view already. */
  onOpen?: () => void;
}): JSX.Element {
  const [, navigate] = useLocation();
  return (
    <div role="group" aria-label="Views">
      <h2>Views</h2>
      {views.map(({ view, name }) => (
        <Link
          key={view}
          href={`/views/${view}`}
          aria-current={view === current ? 'true' : undefined}
          onClick={onOpen}
        >
          {name}
        </Link>
      ))}
      <ViewButton
        className="plain"
        onDone={(view) => {
          navigate(`/views/${view}`);
        }}
      />
    </div>
  );
}

const asItIs = (path: string): string => path;

export function ProjectMenu({
  label,
  project,
  view,
  addressOf = asItIs,
}: {
  /** What the page shows now. */
  label: string;
  /** Without a project and a view, all projects are on the page. */
  project?: string | undefined;
  view?: number;
  /** Adds what the board keeps, such as its filter. */
  addressOf?: (path: string) => string;
}): JSX.Element {
  const { areaRef, buttonRef, isOpen, setIsOpen } = usePopup();
  const { data } = useQuery(queries.projects);
  const { projects = [], workspaces = [] } = data ?? {};
  const used = workspaces.filter(({ workspace }) =>
    projects.some((other) => other.workspace === workspace),
  );
  return (
    <div className="project-menu" ref={areaRef}>
      <button
        ref={buttonRef}
        type="button"
        className="button"
        aria-expanded={isOpen}
        onClick={() => {
          setIsOpen(!isOpen);
        }}
      >
        <span className="cut">{label}</span>
      </button>
      {isOpen && data !== undefined && (
        <div className="popup places" ref={keepInPage}>
          <div role="group" aria-label="Projects">
            {projects.length === 0 && <NewProject workspaces={workspaces} className="plain" />}
            {projects.length > 0 && (
              <Link
                href={addressOf('/board')}
                aria-current={project === undefined && view === undefined ? 'true' : undefined}
                onClick={() => {
                  setIsOpen(false);
                }}
              >
                All projects
              </Link>
            )}
            {used.map(({ workspace, name }) => (
              <Fragment key={workspace}>
                {used.length > 1 && <h2>{name}</h2>}
                {data.projects
                  .filter((other) => other.workspace === workspace)
                  .map((other) => (
                    <Link
                      key={other.key}
                      aria-describedby={`open-${other.key}`}
                      href={addressOf(`/projects/${other.key}/board`)}
                      aria-current={other.key === project ? 'true' : undefined}
                      onClick={() => {
                        setIsOpen(false);
                      }}
                    >
                      <span>{other.name}</span>{' '}
                      <span className="muted" aria-hidden="true">
                        {other.open_tasks}
                      </span>
                      <span id={`open-${other.key}`} hidden>
                        {other.open_tasks} open
                      </span>
                    </Link>
                  ))}
              </Fragment>
            ))}
          </div>
          <Views
            views={data.views}
            current={view}
            onOpen={() => {
              setIsOpen(false);
            }}
          />
          <div>
            <Link href="/projects">Projects</Link>
          </div>
        </div>
      )}
    </div>
  );
}
