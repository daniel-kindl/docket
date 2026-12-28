// The frame of each page: the sidebar, and on the phone the bar at the bottom.
import { useQuery } from '@tanstack/react-query';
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
import { followChanges, queries, useLostAt } from './api.ts';
import { formatClock } from './format.ts';
import { Icon, type IconName } from './icons.tsx';
import { AddIdeaContext, IdeaForm } from './idea-form.tsx';
import { Dialog, DialogButton, useShortcut } from './parts.tsx';
import { firstShare, type Share } from './shares.ts';
import { QuickTask, WriteTaskContext } from './quick.tsx';
import { SearchDialog } from './search-dialog.tsx';
import { NewProject } from './structure.tsx';
import { ViewButton } from './view-button.tsx';

/** The same widths as in the styles. */
const PHONE = window.matchMedia('(max-width: 800px)');
/** Beside the sidebar, a time line has no room here. */
const NARROW = window.matchMedia('(max-width: 1100px)');

function useMatches(query: MediaQueryList): boolean {
  const follow = useCallback(
    (notify: () => void) => {
      query.addEventListener('change', notify);
      return () => {
        query.removeEventListener('change', notify);
      };
    },
    [query],
  );
  return useSyncExternalStore(follow, () => query.matches);
}

export function useIsNarrow(): boolean {
  return useMatches(NARROW);
}

export function useIsPhone(): boolean {
  return useMatches(PHONE);
}

function NavLink({
  href,
  icon,
  isCurrent,
  describedBy,
  onClick,
  children,
}: {
  href: string;
  icon?: IconName;
  /** The element that says more than the name. */
  describedBy?: string;
  isCurrent?: boolean;
  onClick?: (() => void) | undefined;
  children: ReactNode;
}): JSX.Element {
  const [path] = useLocation();
  return (
    <Link
      href={href}
      aria-current={(isCurrent ?? path === href) ? 'page' : undefined}
      aria-describedby={describedBy}
      onClick={() => {
        onClick?.();
      }}
    >
      {icon !== undefined && <Icon name={icon} />}
      {children}
    </Link>
  );
}

/** Each workspace with the boards of its projects. */
function Boards({ list, onClick }: { list: ProjectList; onClick?: () => void }): JSX.Element {
  const [path] = useLocation();
  const used = list.workspaces.filter(({ workspace }) =>
    list.projects.some((project) => project.workspace === workspace),
  );
  return (
    <div className="boards">
      <div className="group-name">
        <NavLink href="/projects" isCurrent={path === '/projects'} onClick={onClick}>
          Projects
        </NavLink>
      </div>
      {list.projects.length === 0 && (
        <NewProject workspaces={list.workspaces} className="new-view" onDone={onClick} />
      )}
      {used.map(({ workspace, name }) => (
        <div key={workspace} className="workspace" role="group" aria-label={name}>
          {used.length > 1 && (
            <div className="workspace-name" aria-hidden="true">
              {name}
            </div>
          )}
          {list.projects
            .filter((project) => project.workspace === workspace)
            .map((project) => (
              <NavLink
                key={project.key}
                href={`/projects/${project.key}/board`}
                isCurrent={
                  path.startsWith(`/projects/${project.key}/`) ||
                  path === `/projects/${project.key}`
                }
                describedBy={`open-${project.key}`}
                onClick={onClick}
              >
                <span className="dot" data-color={project.color} />
                <span className="name">{project.name}</span>
                <span className="amount" aria-hidden="true">
                  {project.open_tasks}
                </span>
                <span id={`open-${project.key}`} hidden>
                  {project.open_tasks} open
                </span>
              </NavLink>
            ))}
        </div>
      ))}
    </div>
  );
}

/** The saved views, and the way to a new one. */
function Views({ list, onClick }: { list: ProjectList; onClick?: () => void }): JSX.Element {
  const [, navigate] = useLocation();
  return (
    <div className="boards" role="group" aria-label="Views">
      <div className="group-name" aria-hidden="true">
        Views
      </div>
      {list.views.map(({ view, name }) => (
        <NavLink key={view} href={`/views/${view}`} icon="list" onClick={onClick}>
          <span className="name">{name}</span>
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

function PlanLink({ onClick }: { onClick?: () => void }): JSX.Element {
  const [path] = useLocation();
  return (
    <NavLink href="/plan" icon="roadmap" isCurrent={path.startsWith('/plan')} onClick={onClick}>
      Plan
    </NavLink>
  );
}

function DumpLink(): JSX.Element {
  const [path] = useLocation();
  return (
    <NavLink href="/dump" icon="dump" isCurrent={path.startsWith('/dump')}>
      Dump
    </NavLink>
  );
}

function LastLinks({
  onClick,
  onSearch,
}: {
  onClick?: () => void;
  onSearch: () => void;
}): JSX.Element {
  return (
    <>
      <NavLink href="/time" icon="time" onClick={onClick}>
        Time
      </NavLink>
      <button
        type="button"
        className="to-search"
        aria-keyshortcuts="/"
        onClick={() => {
          onClick?.();
          onSearch();
        }}
      >
        <Icon name="search" />
        Search
        <kbd aria-hidden="true">/</kbd>
      </button>
    </>
  );
}

/** The views, the projects and the settings. */
function Below({
  hasProblem,
  onClick,
}: {
  hasProblem: boolean;
  onClick?: () => void;
}): JSX.Element {
  const [path] = useLocation();
  const { data } = useQuery(queries.projects);
  return (
    <>
      {data !== undefined && (
        <>
          <Views list={data} {...(onClick === undefined ? {} : { onClick })} />
          <Boards list={data} {...(onClick === undefined ? {} : { onClick })} />
        </>
      )}
      <div className="boards last">
        <NavLink
          href={hasProblem ? '/settings/connections' : '/settings'}
          icon="settings"
          isCurrent={path.startsWith('/settings')}
          onClick={onClick}
        >
          Settings
          {hasProblem && <Problem />}
        </NavLink>
      </div>
    </>
  );
}

function Problem(): JSX.Element {
  return (
    <span className="count problem">
      <Icon name="warning" />
      <span className="hidden-text">A connection has a problem</span>
    </span>
  );
}

/** What the page shows is old, because Docket does not answer. */
function Lost(): JSX.Element {
  const lostAt = useLostAt();
  return (
    <div className="lost" role="status">
      {lostAt !== undefined && (
        <p>
          <Icon name="warning" />
          <span>
            Docket does not answer.
            {lostAt > 0 && ` This is the state of ${formatClock(lostAt)}.`}
          </span>
        </p>
      )}
    </div>
  );
}

/** The key `/` opens the search, when no field takes it and no dialog is open. */
function useSearchKey(onOpen: () => void): void {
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
      // The page of the search has a field of its own.
      const field = document.getElementById('search');
      if (field === null) {
        onOpen();
      } else {
        field.focus();
      }
    };
    window.addEventListener('keydown', open);
    return () => {
      window.removeEventListener('keydown', open);
    };
  }, [onOpen]);
}

/** The worker opens this address when the browser did not keep a share. */
const isNotShared = (): boolean => new URLSearchParams(location.search).has('not-shared');

export function Shell({ children }: { children: ReactNode }): JSX.Element {
  const [path, navigate] = useLocation();
  const { data } = useQuery(queries.home);
  const isPhone = useIsPhone();
  useEffect(followChanges, []);
  const [isSearching, setIsSearching] = useState(false);
  const search = useCallback(() => {
    setIsSearching(true);
  }, []);
  useSearchKey(search);
  const [isWriting, setIsWriting] = useState(false);
  const writeTask = useCallback(() => {
    setIsWriting(true);
  }, []);
  useShortcut('N', writeTask);
  /** The files that a new idea starts with, while its form is open. */
  const [adding, setAdding] = useState<File[]>();
  const addIdea = useCallback((files: File[] = []) => {
    setAdding(files);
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
  const hasProblem = data?.has_problem === true;
  return (
    <div className="shell">
      <Lost />
      <nav aria-label="Main">
        <div className="brand">
          <span className="logo">
            <Icon name="check" />
          </span>
          Docket
        </div>
        {!isPhone && (
          <div className="write">
            <button type="button" aria-keyshortcuts="Alt+N" onClick={writeTask}>
              <Icon name="add" />
              New task
              <kbd aria-hidden="true">Alt N</kbd>
            </button>
            <button
              type="button"
              aria-label="Add idea"
              aria-keyshortcuts="Alt+I"
              title="Add idea (Alt I)"
              onClick={() => {
                addIdea();
              }}
            >
              <Icon name="dump" />
            </button>
          </div>
        )}
        <div role="status">
          {saved !== undefined && <Link href={saved.href}>{saved.text}</Link>}
        </div>
        <NavLink href="/" icon="inbox" isCurrent={path === '/' || path.startsWith('/waiting/')}>
          Inbox
          {data !== undefined && data.waiting > 0 && <span className="count">{data.waiting}</span>}
        </NavLink>
        <NavLink href="/board" icon="board">
          Board
        </NavLink>
        {isPhone ? (
          <>
            <DialogButton label={<Icon name="add" />} name="Add" title="Add" className="add">
              {(close) => (
                <div className="choices">
                  <button
                    type="button"
                    className="button"
                    onClick={() => {
                      close();
                      writeTask();
                    }}
                  >
                    <Icon name="board" />
                    Task
                  </button>
                  <button
                    type="button"
                    className="button"
                    onClick={() => {
                      close();
                      addIdea();
                    }}
                  >
                    <Icon name="dump" />
                    Idea
                  </button>
                </div>
              )}
            </DialogButton>
            <DumpLink />
            <DialogButton
              label={
                <>
                  <Icon name="list" />
                  More
                  {hasProblem && <Problem />}
                </>
              }
              title="More"
              className="more"
            >
              {(close) => (
                <div className="menu">
                  <PlanLink onClick={close} />
                  <LastLinks onClick={close} onSearch={search} />
                  <Below hasProblem={hasProblem} onClick={close} />
                  <button type="button" className="button" onClick={close}>
                    Close
                  </button>
                </div>
              )}
            </DialogButton>
          </>
        ) : (
          <>
            <PlanLink />
            <DumpLink />
            <LastLinks onSearch={search} />
            <Below hasProblem={hasProblem} />
          </>
        )}
      </nav>
      <SearchDialog isOpen={isSearching} onChange={setIsSearching} />
      <QuickTask
        isOpen={isWriting}
        onChange={setIsWriting}
        onDone={(id) => {
          setSaved({ href: `/tasks/${id}`, text: `${id} created`, path });
        }}
      />
      <Dialog
        title="Add idea"
        isOpen={adding !== undefined || share !== undefined}
        onChange={(isOpen) => {
          if (!isOpen) {
            setAdding(undefined);
            setShare(undefined);
          }
        }}
      >
        {(close) => (
          <IdeaForm
            key={share?.revision ?? ''}
            share={share}
            files={adding}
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
        <WriteTaskContext value={writeTask}>
          <AddIdeaContext value={addIdea}>{children}</AddIdeaContext>
        </WriteTaskContext>
      </main>
    </div>
  );
}
