// The frame of each page: the sidebar, and on the phone the bar at the bottom.
import {
  createContext,
  useCallback,
  useEffect,
  useState,
  useSyncExternalStore,
  type JSX,
  type ReactNode,
} from 'react';
import { Link, useLocation } from 'wouter';
import { followChanges, useLostAt } from './api.ts';
import { formatClock } from './format.ts';
import { Icon } from './icons.tsx';
import { AddIdeaContext, IdeaForm } from './idea-form.tsx';
import { Dialog, DialogButton, useShortcut } from './parts.tsx';
import { firstShare, type Share } from './shares.ts';
import { QuickTask, WriteTaskContext } from './quick.tsx';
import { SearchDialog } from './search-dialog.tsx';
import { InboxContext, useInbox, Waiting, type Inbox } from './waiting.tsx';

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
  isCurrent,
  children,
}: {
  href: string;
  isCurrent: boolean;
  children: ReactNode;
}): JSX.Element {
  return (
    <Link href={href} aria-current={isCurrent ? 'page' : undefined}>
      {children}
    </Link>
  );
}

export function ConnectionProblem(): JSX.Element {
  return (
    <span className="problem">
      <Icon name="warning" />
      <span className="hidden-text">A connection has a problem</span>
    </span>
  );
}

/** With a problem, the settings open where it is. */
export const settingsPath = (hasProblem: boolean): string =>
  hasProblem ? '/settings/connections' : '/settings';

/** Opens the search, which the frame has. */
export const SearchContext = createContext<() => void>(() => undefined);

/** The pages under each entry. The rest of the entries have only their own. */
function entryOf(path: string, isPhone: boolean): string {
  const [first = ''] = path.split('/').slice(1);
  if (first === '' || first === 'waiting') {
    return 'inbox';
  }
  if (isPhone && (['search', 'settings', 'views'].includes(first) || path === '/projects')) {
    return 'more';
  }
  return ['tasks', 'projects', 'views'].includes(first) ? 'board' : first;
}

/** The entries of the sidebar, and on the phone those of the bar at the bottom. */
function Entries({
  inbox: { data },
  isPhone,
  onSearch,
}: {
  inbox: Inbox;
  isPhone: boolean;
  onSearch: () => void;
}): JSX.Element {
  const [path] = useLocation();
  const entry = entryOf(path, isPhone);
  const waiting = data?.waiting ?? 0;
  const problem = data?.has_problem === true && <ConnectionProblem />;
  return (
    <>
      <NavLink href="/" isCurrent={entry === 'inbox'}>
        Inbox
        {waiting > 0 && (
          <>
            {' '}
            <span className="count">{waiting}</span>
          </>
        )}
      </NavLink>
      <NavLink href="/board" isCurrent={entry === 'board'}>
        Board
      </NavLink>
      <NavLink href="/plan" isCurrent={entry === 'plan'}>
        Plan
      </NavLink>
      <NavLink href="/dump" isCurrent={entry === 'dump'}>
        Dump
      </NavLink>
      <NavLink href="/time" isCurrent={entry === 'time'}>
        Time
      </NavLink>
      {isPhone ? (
        <NavLink href="/more" isCurrent={entry === 'more'}>
          More{problem}
        </NavLink>
      ) : (
        <>
          <button
            type="button"
            className="to-search"
            aria-keyshortcuts="/"
            aria-current={entry === 'search' ? 'page' : undefined}
            onClick={onSearch}
          >
            Search
          </button>
          <NavLink href={settingsPath(problem !== false)} isCurrent={entry === 'settings'}>
            Settings{problem}
          </NavLink>
        </>
      )}
    </>
  );
}

/** What the page shows is old, because Docket does not answer. */
function Lost(): JSX.Element {
  const lostAt = useLostAt();
  return (
    <div className="lost" role="status">
      {lostAt !== undefined && (
        <p>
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
  const inbox = useInbox();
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
  return (
    <div className="shell">
      <Lost />
      <nav aria-label="Main">
        {!isPhone && <div className="brand">docket</div>}
        <Entries inbox={inbox} isPhone={isPhone} onSearch={search} />
        {!isPhone && <Waiting inbox={inbox} hasCurrent />}
        <div role="status">
          {saved !== undefined && <Link href={saved.href}>{saved.text}</Link>}
        </div>
        {!isPhone && (
          <div className="write">
            <button type="button" className="button" aria-keyshortcuts="Alt+N" onClick={writeTask}>
              New task
            </button>
            <button
              type="button"
              className="button"
              aria-label="Add idea"
              aria-keyshortcuts="Alt+I"
              onClick={() => {
                addIdea();
              }}
            >
              Idea
            </button>
          </div>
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
        {isPhone && (
          <div className="phone-head">
            <div className="brand">docket</div>
            <DialogButton label="Add" title="Add">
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
                    Idea
                  </button>
                </div>
              )}
            </DialogButton>
          </div>
        )}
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
          <AddIdeaContext value={addIdea}>
            <SearchContext value={search}>
              <InboxContext value={inbox}>{children}</InboxContext>
            </SearchContext>
          </AddIdeaContext>
        </WriteTaskContext>
      </main>
    </div>
  );
}
