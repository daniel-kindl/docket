// The frame of each page: the sidebar, and on the phone the bar at the bottom.
import {
  useCallback,
  useEffect,
  useState,
  useSyncExternalStore,
  type JSX,
  type ReactNode,
} from 'react';
import { Link, useLocation } from 'wouter';
import type { Home } from '../shared/schemas.ts';
import { followChanges, useLostAt } from './api.ts';
import { chunk } from './chunk.tsx';
import { formatClock } from './format.ts';
import { Icon } from './icons.tsx';
import { AddIdeaContext, IdeaForm } from './idea-form.tsx';
import { Brand, Dialog, useShortcut } from './parts.tsx';
import { usePlace } from './place.ts';
import { Projects, SavedViews } from './places.tsx';
import { firstShare, type Share } from './shares.ts';
import { QuickTask, WriteTaskContext } from './quick.tsx';
import { Running } from './running.tsx';
import { SayContext } from './say.ts';
import { UndoOffer } from './undo.tsx';
import { Updating } from './updating.tsx';
import { InboxContext, useInbox } from './waiting.tsx';
import './head.css';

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

function ConnectionProblem(): JSX.Element {
  return (
    <span className="problem">
      <Icon name="warning" />
      <span className="hidden-text">A connection has a problem</span>
    </span>
  );
}

type Marks = Pick<Home, 'has_problem' | 'version'>;

const hasNewVersion = (home: Marks | undefined): boolean => (home?.version.newer ?? null) !== null;

/** What the settings have to say. Beside More on the phone, a dot is enough for a new version. */
export function SettingsMarks({
  home,
  isShort = false,
}: {
  home: Marks | undefined;
  isShort?: boolean;
}): JSX.Element | null {
  const isNew = hasNewVersion(home);
  const hasProblem = home?.has_problem === true;
  if (!isNew && !hasProblem) {
    return null;
  }
  return (
    <span className="nav-marks">
      {isNew &&
        (isShort ? (
          <span className="dot">
            <span className="hidden-text">A new version is there</span>
          </span>
        ) : (
          <span className="mark">Update</span>
        ))}
      {hasProblem && <ConnectionProblem />}
    </span>
  );
}

/** The settings open where that is. A problem comes first. */
export function settingsPath(home: Marks | undefined): string {
  if (home?.has_problem === true) {
    return '/settings#connections';
  }
  return hasNewVersion(home) ? '/settings#version' : '/settings';
}

/** The pages that the bar of the phone has no entry for. */
const IN_MORE = ['more', 'plan', 'time', 'search', 'settings', 'views'];

/** The entry of a page. In the sidebar, a project and a view have their own. */
function entryOf(path: string, isPhone: boolean): string {
  const [first = ''] = path.split('/').slice(1);
  if (first === '' || first === 'waiting') {
    return 'inbox';
  }
  if (!isPhone) {
    return first;
  }
  if (IN_MORE.includes(first) || path === '/projects') {
    return 'more';
  }
  return ['tasks', 'projects'].includes(first) ? 'board' : first;
}

function InboxLink({
  data,
  isCurrent,
}: {
  data: Home | undefined;
  isCurrent: boolean;
}): JSX.Element {
  const waiting = data?.waiting ?? 0;
  return (
    <NavLink href="/" isCurrent={isCurrent}>
      Inbox
      {waiting > 0 && (
        <>
          {' '}
          <span className="count">{waiting}</span>
        </>
      )}
    </NavLink>
  );
}

/** The bar at the bottom of the phone. */
function Bar({ data, onNew }: { data: Home | undefined; onNew: () => void }): JSX.Element {
  const [path] = useLocation();
  const entry = entryOf(path, true);
  return (
    <>
      <InboxLink data={data} isCurrent={entry === 'inbox'} />
      <NavLink href="/board" isCurrent={entry === 'board'}>
        Board
      </NavLink>
      <button type="button" className="plus" aria-label="New" onClick={onNew}>
        <Icon name="plus" />
      </button>
      <NavLink href="/dump" isCurrent={entry === 'dump'}>
        Dump
      </NavLink>
      <NavLink href="/more" isCurrent={entry === 'more'}>
        More
        <SettingsMarks home={data} isShort />
      </NavLink>
    </>
  );
}

const ENTRIES = { board: 'Board', plan: 'Plan', dump: 'Dump', time: 'Time' };

/** All but the end of the sidebar. */
function Entries({
  data,
  onFind,
  onNew,
}: {
  data: Home | undefined;
  onFind: () => void;
  onNew: () => void;
}): JSX.Element {
  const [path] = useLocation();
  const entry = entryOf(path, false);
  return (
    <>
      <Brand />
      <div className="tools">
        <button
          type="button"
          className="find"
          aria-keyshortcuts={data?.single_keys === true ? 'Control+K /' : 'Control+K'}
          onClick={onFind}
        >
          Search <kbd aria-hidden="true">Ctrl K</kbd>
        </button>
        <button type="button" className="button" aria-keyshortcuts="Alt+N" onClick={onNew}>
          New
        </button>
      </div>
      <section>
        <InboxLink data={data} isCurrent={entry === 'inbox'} />
        {Object.entries(ENTRIES).map(([name, label]) => (
          <NavLink key={name} href={`/${name}`} isCurrent={entry === name}>
            {label}
          </NavLink>
        ))}
      </section>
      <Projects />
      <SavedViews />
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
function useSearchKey(isOn: boolean): void {
  const [, navigate] = useLocation();
  useEffect(() => {
    if (!isOn) {
      return undefined;
    }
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
  }, [navigate, isOn]);
}

/** Ctrl and K open the palette on each page, also from a text field. */
function usePaletteKey(onOpen: () => void): void {
  useEffect(() => {
    const open = (event: KeyboardEvent): void => {
      const { key, ctrlKey, metaKey, altKey, shiftKey } = event;
      if (!(ctrlKey || metaKey) || altKey || shiftKey || key.toLowerCase() !== 'k') {
        return;
      }
      // Else the browser goes to a field of its own.
      event.preventDefault();
      if (!event.repeat && document.querySelector('dialog[open]') === null) {
        onOpen();
      }
    };
    window.addEventListener('keydown', open);
    return () => {
      window.removeEventListener('keydown', open);
    };
  }, [onOpen]);
}

const Palette = chunk('palette', async () => (await import('./palette.tsx')).Palette);

const KINDS = ['task', 'idea'] as const;
type Kind = (typeof KINDS)[number];

/** The worker opens this address when the browser did not keep a share. */
const isNotShared = (): boolean => new URLSearchParams(location.search).has('not-shared');

export function Shell({ children }: { children: ReactNode }): JSX.Element {
  const [path, navigate] = useLocation();
  const inbox = useInbox();
  const isPhone = useIsPhone();
  const place = usePlace(path);
  useEffect(followChanges, []);
  useSearchKey(inbox.data?.single_keys === true);
  const [isFinding, setIsFinding] = useState(false);
  const find = useCallback(() => {
    setIsFinding(true);
  }, []);
  usePaletteKey(find);
  /** What the owner writes in the dialog. */
  const [writing, setWriting] = useState<Kind>();
  /** The forms of the open dialog. The one that is not shown keeps what the owner wrote. */
  const [forms, setForms] = useState<Kind[]>([]);
  const writeTask = useCallback(() => {
    setWriting('task');
    setForms(['task']);
  }, []);
  useShortcut('N', writeTask);
  /** The files that a new idea starts with. */
  const [files, setFiles] = useState<File[]>([]);
  const addIdea = useCallback((given: File[] = []) => {
    setFiles(given);
    setWriting('idea');
    setForms(['idea']);
  }, []);
  useShortcut('I', addIdea);
  const [saved, setSaved] = useState<{ href: string; text: string; path: string }>();
  const say = useCallback(
    (text: string, href: string) => {
      setSaved({ href, text, path });
    },
    [path],
  );
  // The message is over when the owner opens another page.
  if (saved !== undefined && saved.path !== path) {
    setSaved(undefined);
  }
  /** What a save of an idea did not store, when the owner closed the dialog during it. */
  const [refused, setRefused] = useState<{ key: number; text: string }[]>(() =>
    isNotShared() ? [{ key: 1, text: 'The shared content did not arrive. Share it again.' }] : [],
  );
  const [share, setShare] = useState<Share>();
  /** Ends one form. Its answer can come late, and must not close the other one. */
  const endForm = (kind: Kind): void => {
    setForms((open) => open.filter((one) => one !== kind));
    setWriting((now) => (now === kind ? undefined : now));
    if (kind === 'idea') {
      setFiles([]);
      setShare(undefined);
    }
  };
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
  // From here on, only the new page of a version ends the update.
  const [isUpdating, setIsUpdating] = useState(false);
  if (!isUpdating && typeof inbox.data?.update.running === 'string') {
    setIsUpdating(true);
  }
  if (isUpdating) {
    return <Updating />;
  }
  const kind = share === undefined ? writing : 'idea';
  const timer = inbox.data?.timer ?? null;
  return (
    <div className="shell">
      <Lost />
      <UndoOffer />
      <nav aria-label="Main">
        {!isPhone && <Entries data={inbox.data} onFind={find} onNew={writeTask} />}
        <div className="foot">
          <div role="status">
            {saved !== undefined && <Link href={saved.href}>{saved.text}</Link>}
          </div>
          {timer !== null && <Running key={timer.task} timer={timer} />}
          {!isPhone && (
            <NavLink href={settingsPath(inbox.data)} isCurrent={path === '/settings'}>
              Settings
              <SettingsMarks home={inbox.data} />
            </NavLink>
          )}
        </div>
        {isPhone && <Bar data={inbox.data} onNew={writeTask} />}
      </nav>
      <Dialog
        title="Search"
        isTitleHidden
        className="palette"
        isOpen={isFinding}
        onChange={setIsFinding}
      >
        {(close) => (
          <Palette home={inbox.data} current={inbox.task} close={close} onNewTask={writeTask} />
        )}
      </Dialog>
      <Dialog
        title={kind === 'task' ? 'New task' : 'Add idea'}
        // A share is an idea. For all else, the two names are the choice.
        isTitleHidden={share === undefined}
        isOpen={kind !== undefined}
        onChange={(isOpen) => {
          if (!isOpen) {
            setWriting(undefined);
            setFiles([]);
            setShare(undefined);
          }
        }}
      >
        {() => (
          <>
            {share === undefined && (
              <div className="segments" role="group" aria-label="Kind">
                {KINDS.map((one) => (
                  <button
                    key={one}
                    type="button"
                    aria-current={one === kind ? 'true' : undefined}
                    onClick={() => {
                      setWriting(one);
                      setForms([...new Set([...forms, one])]);
                    }}
                  >
                    {one === 'task' ? 'Task' : 'Idea'}
                  </button>
                ))}
              </div>
            )}
            {share === undefined && forms.includes('task') && (
              <div hidden={kind !== 'task'}>
                <QuickTask
                  close={() => {
                    endForm('task');
                  }}
                  onDone={(id) => {
                    setSaved({ href: `/tasks/${id}`, text: `${id} created`, path });
                  }}
                />
              </div>
            )}
            {(share !== undefined || forms.includes('idea')) && (
              <div hidden={kind !== 'idea'}>
                <IdeaForm
                  key={share?.revision ?? ''}
                  share={share}
                  files={files}
                  onShareDone={showShare}
                  close={() => {
                    endForm('idea');
                  }}
                  onSaved={(number) => {
                    setSaved({ href: `/dump/${number}`, text: `Idea ${number} saved`, path });
                  }}
                  onRefused={(text) => {
                    setRefused((before) => [
                      ...before,
                      { key: (before.at(-1)?.key ?? 0) + 1, text },
                    ]);
                  }}
                />
              </div>
            )}
          </>
        )}
      </Dialog>
      <main {...place}>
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
            <SayContext value={say}>
              <InboxContext value={inbox}>{children}</InboxContext>
            </SayContext>
          </AddIdeaContext>
        </WriteTaskContext>
      </main>
    </div>
  );
}
