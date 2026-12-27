// The frame of each page: the sidebar, and on the phone the bar at the bottom.
import { useMutation, useQuery } from '@tanstack/react-query';
import {
  useCallback,
  useEffect,
  useState,
  useSyncExternalStore,
  type JSX,
  type ReactNode,
} from 'react';
import { Link, useLocation } from 'wouter';
import type { ProjectList } from '../shared/schemas.ts';
import { client, followChanges, queries, send } from './api.ts';
import { AddIdeaContext, IdeaForm } from './idea-form.tsx';
import { Dialog, DialogButton, useShortcut } from './parts.tsx';
import { firstShare, type Share } from './shares.ts';
import { QuickTask } from './quick.tsx';
import { ViewButton } from './view-button.tsx';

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

/** The saved views, and the way to a new one. */
function Views({ list, onClick }: { list: ProjectList; onClick?: () => void }): JSX.Element {
  const [, navigate] = useLocation();
  return (
    <div className="boards" role="group" aria-label="Views">
      <div className="muted group-name" aria-hidden="true">
        Views
      </div>
      {list.views.map(({ view, name }) => (
        <NavLink key={view} href={`/views/${view}`} onClick={onClick}>
          {name}
        </NavLink>
      ))}
      <ViewButton
        className="new-view"
        onDone={(view) => {
          onClick?.();
          navigate(`/views/${view}`);
        }}
      />
    </div>
  );
}

/** The pages that are not about what waits or what moves. */
function Pages({ onClick }: { onClick?: () => void }): JSX.Element {
  const [path] = useLocation();
  return (
    <>
      <NavLink href="/roadmap" onClick={onClick}>
        Roadmap
      </NavLink>
      <NavLink href="/calendar" onClick={onClick}>
        Calendar
      </NavLink>
      <NavLink href="/search" onClick={onClick}>
        Search
      </NavLink>
      <NavLink href="/dump" isCurrent={path.startsWith('/dump')} onClick={onClick}>
        Dump
      </NavLink>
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

/** The boards of the projects, the views and the way out. */
function Below({
  withLogout,
  onClick,
}: {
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
      {data !== undefined && (
        <>
          <Boards list={data} {...(onClick === undefined ? {} : { onClick })} />
          <Views list={data} {...(onClick === undefined ? {} : { onClick })} />
        </>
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

/** The key `/` goes to the search, when no field takes it and no dialog is open. */
function useSearchKey(): void {
  const [, navigate] = useLocation();
  useEffect(() => {
    const open = (event: KeyboardEvent): void => {
      const { key, ctrlKey, metaKey, altKey, target } = event;
      if (key !== '/' || ctrlKey || metaKey || altKey) {
        return;
      }
      const isField =
        target instanceof Element &&
        target.closest('input, textarea, select, [contenteditable]') !== null;
      if (isField || document.querySelector('dialog[open]') !== null) {
        return;
      }
      event.preventDefault();
      // The field is there on the search page only.
      const field = document.getElementById('search');
      if (field === null) {
        navigate('/search');
      } else {
        field.focus();
      }
    };
    window.addEventListener('keydown', open);
    return () => {
      window.removeEventListener('keydown', open);
    };
  }, [navigate]);
}

/** The worker opens this address when the browser did not keep a share. */
const isNotShared = (): boolean => new URLSearchParams(location.search).has('not-shared');

export function Shell({ children }: { children: ReactNode }): JSX.Element {
  const [path, navigate] = useLocation();
  const { data } = useQuery(queries.home);
  const isPhone = useIsPhone();
  useEffect(followChanges, []);
  useSearchKey();
  const [isAdding, setIsAdding] = useState(false);
  const addIdea = useCallback(() => {
    setIsAdding(true);
  }, []);
  useShortcut('I', addIdea);
  const [saved, setSaved] = useState<{ href: string; text: string; path: string }>();
  // The message is over when the owner opens another page.
  if (saved !== undefined && saved.path !== path) {
    setSaved(undefined);
  }
  /** What a save of an idea did not store, when the owner closed the dialog during it. */
  const [refused, setRefused] = useState<{ key: number; text: string }[]>(() =>
    isNotShared() ? [{ key: 1, text: 'The shared content did not arrive. Share it again.' }] : [],
  );
  const [share, setShare] = useState<Share>();
  const showShare = useCallback(() => {
    firstShare().then(setShare, () => {
      setShare(undefined);
    });
  }, []);
  useEffect(() => {
    showShare();
    if (isNotShared()) {
      navigate('/dump', { replace: true });
    }
  }, [showShare, navigate]);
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
        <QuickTask
          onDone={(id) => {
            setSaved({ href: `/tasks/${id}`, text: `${id} created`, path });
          }}
        />
        {!isPhone && (
          <button type="button" className="add-idea" aria-keyshortcuts="Alt+I" onClick={addIdea}>
            Add idea
            <kbd aria-hidden="true">Alt I</kbd>
          </button>
        )}
        <div role="status">
          {saved !== undefined && <Link href={saved.href}>{saved.text}</Link>}
        </div>
        {isPhone ? (
          <DialogButton label="More" title="More" className="more">
            {(close) => (
              <div className="menu">
                <button
                  type="button"
                  className="button"
                  onClick={() => {
                    close();
                    addIdea();
                  }}
                >
                  Add idea
                </button>
                <Pages onClick={close} />
                <Below withLogout={withLogout} onClick={close} />
                <button type="button" className="button" onClick={close}>
                  Close
                </button>
              </div>
            )}
          </DialogButton>
        ) : (
          <Below withLogout={withLogout} />
        )}
      </nav>
      <Dialog
        title="Add idea"
        isOpen={isAdding || share !== undefined}
        onChange={(isOpen) => {
          if (!isOpen) {
            setIsAdding(false);
            setShare(undefined);
          }
        }}
      >
        {(close) => (
          <IdeaForm
            key={share?.revision ?? ''}
            share={share}
            onShareDone={showShare}
            close={close}
            onSaved={(number) => {
              setSaved({ href: `/dump/${number}`, text: `Idea ${number} saved`, path });
            }}
            onRefused={(text) => {
              setRefused((before) => [...before, { key: (before.at(-1)?.key ?? 0) + 1, text }]);
            }}
          />
        )}
      </Dialog>
      <main>
        {refused.length > 0 && (
          <div className="top" role="alert">
            <div className="wide danger">
              {refused.map(({ key, text }) => (
                <p key={key}>{text}</p>
              ))}
            </div>
            <button
              type="button"
              className="button"
              onClick={() => {
                setRefused([]);
              }}
            >
              Close
            </button>
          </div>
        )}
        <AddIdeaContext value={addIdea}>{children}</AddIdeaContext>
      </main>
    </div>
  );
}
