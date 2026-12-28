// The frame of each page: the sidebar, and on the phone the bar at the bottom.
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type JSX,
  type ReactNode,
  type RefObject,
  type UIEventHandler,
} from 'react';
import { Link, useLocation } from 'wouter';
import { followChanges, MOVES, useLostAt } from './api.ts';
import { formatClock } from './format.ts';
import { Icon } from './icons.tsx';
import { AddIdeaContext, IdeaForm } from './idea-form.tsx';
import { Dialog, DialogButton, useShortcut } from './parts.tsx';
import { firstShare, type Share } from './shares.ts';
import { QuickTask, WriteTaskContext } from './quick.tsx';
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
  shortcut,
  children,
}: {
  href: string;
  isCurrent: boolean;
  shortcut?: string;
  children: ReactNode;
}): JSX.Element {
  return (
    <Link href={href} aria-current={isCurrent ? 'page' : undefined} aria-keyshortcuts={shortcut}>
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
  hasProblem ? '/settings#connections' : '/settings';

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
function Entries({ inbox: { data }, isPhone }: { inbox: Inbox; isPhone: boolean }): JSX.Element {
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
          <NavLink href="/search" isCurrent={entry === 'search'} shortcut="/">
            Search
          </NavLink>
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
          Docket does not answer.
          {lostAt > 0 && ` This is the state of ${formatClock(lostAt)}.`}
        </p>
      )}
    </div>
  );
}

/** The key `/` opens the search, when no field takes it and no dialog is open. */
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

/**
 * A page opens at its top, and the button Back of the browser opens it where the owner left it.
 * The browser keeps only the position of a whole document, and here a part of it scrolls.
 */
function usePlace(path: string): {
  ref: RefObject<HTMLElement | null>;
  onScroll: UIEventHandler<HTMLElement>;
} {
  const ref = useRef<HTMLElement>(null);
  const placesRef = useRef(new Map<string, number>());
  const isBackRef = useRef(false);
  useEffect(() => {
    const note = ({ type }: Event): void => {
      isBackRef.current = type === 'popstate';
    };
    // Before the router, which shows the other page.
    for (const move of MOVES) {
      window.addEventListener(move, note, { capture: true });
    }
    return () => {
      for (const move of MOVES) {
        window.removeEventListener(move, note, { capture: true });
      }
    };
  }, []);
  useLayoutEffect(() => {
    ref.current?.scrollTo({ top: isBackRef.current ? (placesRef.current.get(path) ?? 0) : 0 });
  }, [path]);
  return {
    ref,
    onScroll: ({ currentTarget }) => {
      placesRef.current.set(path, currentTarget.scrollTop);
    },
  };
}

/** The worker opens this address when the browser did not keep a share. */
const isNotShared = (): boolean => new URLSearchParams(location.search).has('not-shared');

export function Shell({ children }: { children: ReactNode }): JSX.Element {
  const [path, navigate] = useLocation();
  const inbox = useInbox();
  const isPhone = useIsPhone();
  const place = usePlace(path);
  useEffect(followChanges, []);
  useSearchKey();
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
        <Entries inbox={inbox} isPhone={isPhone} />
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
      <main {...place}>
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
            <InboxContext value={inbox}>{children}</InboxContext>
          </AddIdeaContext>
        </WriteTaskContext>
      </main>
    </div>
  );
}
