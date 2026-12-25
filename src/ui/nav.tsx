// The frame of each page: the sidebar, and on the phone the bar at the bottom.
import { useMutation, useQuery } from '@tanstack/react-query';
import { useEffect, useSyncExternalStore, type JSX, type ReactNode } from 'react';
import { Link, useLocation } from 'wouter';
import type { ProjectList } from '../shared/schemas.ts';
import { client, followChanges, queries, send } from './api.ts';
import { DialogButton } from './parts.tsx';
import { QuickTask } from './quick.tsx';

/** The same width as in the styles. */
const PHONE = window.matchMedia('(max-width: 800px)');

function followWidth(notify: () => void): () => void {
  PHONE.addEventListener('change', notify);
  return () => {
    PHONE.removeEventListener('change', notify);
  };
}

export function useIsPhone(): boolean {
  return useSyncExternalStore(followWidth, () => PHONE.matches);
}

function NavLink({
  href,
  isCurrent,
  onClick,
  children,
}: {
  href: string;
  isCurrent?: boolean;
  onClick?: (() => void) | undefined;
  children: ReactNode;
}): JSX.Element {
  const [path] = useLocation();
  return (
    <Link
      href={href}
      aria-current={(isCurrent ?? path === href) ? 'page' : undefined}
      onClick={() => {
        onClick?.();
      }}
    >
      {children}
    </Link>
  );
}

/** Each workspace with the boards of its projects. */
function Boards({ list, onClick }: { list: ProjectList; onClick?: () => void }): JSX.Element {
  return (
    <>
      {list.workspaces.map(({ workspace, name }) => {
        const projects = list.projects.filter((project) => project.workspace === workspace);
        return projects.length === 0 ? null : (
          <div key={workspace} className="boards" role="group" aria-label={name}>
            <div className="muted group-name" aria-hidden="true">
              {name}
            </div>
            {projects.map((project) => (
              <NavLink key={project.key} href={`/projects/${project.key}/board`} onClick={onClick}>
                {project.name}
              </NavLink>
            ))}
          </div>
        );
      })}
    </>
  );
}

/** The pages that are not about what waits or what moves. */
function Pages({ onClick }: { onClick?: () => void }): JSX.Element {
  const [path] = useLocation();
  return (
    <>
      <NavLink
        href="/projects"
        isCurrent={path.startsWith('/projects') && !path.endsWith('/board')}
        onClick={onClick}
      >
        Projects
      </NavLink>
      <NavLink href="/time" onClick={onClick}>
        Time
      </NavLink>
      <NavLink href="/keys" onClick={onClick}>
        Keys
      </NavLink>
    </>
  );
}

/** The boards of the projects, and the way out. */
function Below({
  withBoards,
  withLogout,
  onClick,
}: {
  withBoards: boolean;
  withLogout: boolean;
  onClick?: () => void;
}): JSX.Element {
  const [, navigate] = useLocation();
  const { data } = useQuery(queries.projects);
  const logout = useMutation({
    mutationFn: async () => send('POST', '/api/logout'),
    onSuccess: () => {
      client.clear();
      navigate('/login');
    },
  });
  return (
    <>
      {withBoards && data !== undefined && (
        <Boards list={data} {...(onClick === undefined ? {} : { onClick })} />
      )}
      {withLogout && (
        <button
          className="logout"
          type="button"
          onClick={() => {
            logout.mutate();
          }}
        >
          Log out
        </button>
      )}
    </>
  );
}

export function Shell({ children }: { children: ReactNode }): JSX.Element {
  const [path] = useLocation();
  const { data } = useQuery(queries.home);
  const isPhone = useIsPhone();
  useEffect(followChanges, []);
  const withLogout = data?.login === true;
  return (
    <div className="shell">
      <nav aria-label="Main">
        <div className="brand">Docket</div>
        <NavLink href="/" isCurrent={path === '/' || path.startsWith('/waiting/')}>
          <span>Waiting for you</span>
          {data !== undefined && data.waiting > 0 && <span className="count">{data.waiting}</span>}
        </NavLink>
        <NavLink href="/board">Board</NavLink>
        {!isPhone && <Pages />}
        <QuickTask />
        {isPhone ? (
          <DialogButton label="More" title="More" className="more">
            {(close) => (
              <div className="menu">
                <Pages onClick={close} />
                <Below withBoards withLogout={withLogout} onClick={close} />
                <button type="button" className="button" onClick={close}>
                  Close
                </button>
              </div>
            )}
          </DialogButton>
        ) : (
          // The page of the projects has this list itself, so the sidebar leaves it out there.
          <Below withBoards={path !== '/projects'} withLogout={withLogout} />
        )}
      </nav>
      <main>{children}</main>
    </div>
  );
}
