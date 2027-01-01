// The only connection to the server. The UI draws the answers and has no rules of its own.
import { MutationCache, QueryCache, QueryClient, queryOptions } from '@tanstack/react-query';
import { useSyncExternalStore } from 'react';
import { navigate } from 'wouter/use-browser-location';
import type {
  About,
  Startable,
  Board,
  Calendar,
  Connections,
  RefusedIdea,
  CurrentText,
  FindPage,
  Home,
  IdeaList,
  IdeaPage,
  KeyList,
  LoginState,
  Plan,
  ProjectList,
  ProjectPage,
  ProjectTasks,
  Roadmap,
  Task,
  TaskChoices,
  TimePage,
  Undo,
  ViewPage,
} from '../shared/schemas.ts';
import { FIRST_TASKS } from './more.ts';

export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
    /** What the task or the item has now, when an edit was refused because of it. */
    readonly current?: CurrentText | RefusedIdea,
    /** What is wrong with each field of the form. */
    readonly fields?: Readonly<Record<string, string>>,
  ) {
    super(message);
  }
}

/** Whether the same request can work later. The server did not refuse it. */
export const isFailure = (error: Error | null): boolean =>
  error instanceof ApiError && (error.status === 0 || error.status >= 500);

/** A server that hangs. The page waited long enough, so it does not try twice more before it says so. */
export class LateError extends ApiError {
  constructor() {
    super(0, 'Docket does not answer.');
  }
}

/** A read without an answer after this time has none. A save can take longer, such as a large file. */
export const LATE = 15_000;
/** The rest of an answer that has begun can take this long. */
const LATE_END = 60_000;

/** These store nothing that the owner could lose, so they have the limit of a read. */
const LIKE_READS = ['/api/login', '/api/tasks/choices'];

export async function send(method: string, path: string, body?: unknown): Promise<unknown> {
  const request = {
    method,
    ...(body === undefined
      ? {}
      : { body: JSON.stringify(body), headers: { 'content-type': 'application/json' } }),
  };
  if (method === 'GET' || LIKE_READS.includes(path)) {
    return callInTime(path, request);
  }
  const session = sessions;
  const answer = await call(path, request);
  const { undo } = (answer ?? {}) as { undo?: Undo | null };
  if (undo !== undefined && session === sessions) {
    // Null is a change that nobody can take back. An offer from before it is over then.
    setUndo(undo ?? undefined);
  }
  return answer;
}

let offered: Undo | undefined;
/** How many logins this page had. */
let sessions = 0;
const undoWatchers = new Set<() => void>();

/** With `word`, only while this one is still the last. */
export function setUndo(undo: Undo | undefined, word = offered?.word): void {
  if (offered?.word !== word) {
    return;
  }
  offered = undo;
  for (const watcher of undoWatchers) {
    watcher();
  }
}

/** An offer belongs to its session, also one that is still on its way. */
export function endOffers(): void {
  sessions += 1;
  setUndo(undefined);
}

/** The last change that the owner can take back. */
export function useUndo(): Undo | undefined {
  return useSyncExternalStore(
    (watcher) => {
      undoWatchers.add(watcher);
      return () => {
        undoWatchers.delete(watcher);
      };
    },
    () => offered,
  );
}

/** The page has what the server saved, also when it cannot load again after that. */
export async function saveProject(key: string, changes: unknown): Promise<void> {
  const saved = await send('PATCH', `/api/projects/${key}`, changes);
  const { queryKey } = queries.project(key);
  // An answer from before the save must not replace it.
  await client.cancelQueries({ queryKey });
  client.setQueryData(queryKey, saved as ProjectPage);
}

export async function sendFile(
  path: string,
  file: File,
  more: { request?: string | undefined; project?: string | undefined } = {},
): Promise<unknown> {
  const search = new URLSearchParams({ name: file.name });
  for (const [name, value] of Object.entries(more)) {
    if (value !== undefined) {
      search.set(name, value);
    }
  }
  return call(`${path}?${search.toString()}`, { method: 'POST', body: file });
}

/** A proxy answers so for a server behind it. Docket has only one error of its own there. */
const GATEWAY = [502, 503, 504];

async function callInTime(path: string, request: RequestInit): Promise<unknown> {
  const limit = new AbortController();
  const stop = (): void => {
    limit.abort();
  };
  let timer = window.setTimeout(stop, LATE);
  try {
    return await call(path, { ...request, signal: limit.signal }, () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(stop, LATE_END);
    });
  } catch (error) {
    throw limit.signal.aborted ? new LateError() : error;
  } finally {
    window.clearTimeout(timer);
  }
}

async function call(path: string, request: RequestInit, onStart?: () => void): Promise<unknown> {
  const response = await fetch(path, request).catch(() => {
    throw new ApiError(0, 'Docket does not answer.');
  });
  onStart?.();
  const answer: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    const { error } = (answer ?? {}) as {
      error?: {
        code?: unknown;
        message?: unknown;
        current?: CurrentText | RefusedIdea;
        fields?: Record<string, string>;
      };
    };
    // A proxy can have a limit of its own. Docket got nothing then, but it runs.
    if (response.status === 413 && typeof error?.code !== 'string') {
      throw new ApiError(413, 'The request is too large.');
    }
    // Each other error comes from a proxy before a Docket that does not run.
    const isGateway = GATEWAY.includes(response.status) && error?.code !== 'github_unavailable';
    throw typeof error?.code === 'string' && typeof error.message === 'string' && !isGateway
      ? new ApiError(response.status, error.message, error.current, error.fields)
      : new ApiError(0, 'Docket does not answer.');
  }
  // The connection ended within the answer.
  if (answer === null) {
    throw new ApiError(0, 'Docket does not answer.');
  }
  return answer;
}

/** Removes the answers of this session, once: the login page has an answer of its own there. */
export function openLogin(): void {
  if (location.pathname !== '/login') {
    client.clear();
    endOffers();
    navigate('/login');
  }
}

function toLogin(error: Error): void {
  if (error instanceof ApiError && error.status === 401) {
    openLogin();
  }
}

/** What the router sends when the address changes, also to the same one, and the browser. */
export const MOVES = ['pushState', 'replaceState', 'popstate'];

/**
 * Leaves a page after its last action. The answer is complete only when all lists are new, and
 * until then the owner can open another page, which must stay.
 */
export function leave(from: string, to: string, options?: { replace: boolean }): void {
  if (location.pathname === from) {
    navigate(to, options);
  }
}

/** Without the cancellation, a page that loads for the first time keeps an answer from before. */
async function readAgain(): Promise<void> {
  await client.cancelQueries();
  await client.invalidateQueries();
}

let lastRead: Promise<void> | undefined;

/** Ends when the page has the newest data. A later call cancels the queries of this one. */
async function refresh(): Promise<void> {
  lastRead = readAgain();
  let awaited: Promise<void> | undefined;
  while (awaited !== lastRead) {
    awaited = lastRead;
    await awaited;
  }
}

/** The queries without an answer of Docket. One part of a page can fail while the others load. */
const failed = new Set<string>();
/** Of when the page is while Docket does not answer: of its oldest part, or 0 without anything. */
let lostAt: number | undefined;
let again: number | undefined;
const watchers = new Set<() => void>();

function checkLost(): void {
  const shown = [...failed]
    .map((hash) => client.getQueryCache().get(hash))
    .filter((query) => query?.isActive() === true);
  const times = shown.map((query) => query?.state.dataUpdatedAt ?? 0).filter((at) => at > 0);
  const now = shown.length === 0 ? undefined : times.length === 0 ? 0 : Math.min(...times);
  if (now === lostAt) {
    return;
  }
  lostAt = now;
  if (now === undefined) {
    window.clearInterval(again);
    again = undefined;
  } else {
    again ??= window.setInterval(() => {
      // A slow answer needs its time, and a hidden page asks when it is seen again.
      if (client.isFetching() === 0 && !document.hidden) {
        void refresh();
      }
    }, ASK_AGAIN);
  }
  for (const watcher of watchers) {
    watcher();
  }
}

export function useLostAt(): number | undefined {
  return useSyncExternalStore(
    (watcher) => {
      watchers.add(watcher);
      return () => {
        watchers.delete(watcher);
      };
    },
    () => lostAt,
  );
}

export const client = new QueryClient({
  queryCache: new QueryCache({
    onError: (error, query) => {
      toLogin(error);
      if (error instanceof ApiError && error.status === 0) {
        failed.add(query.queryHash);
      } else {
        failed.delete(query.queryHash);
      }
      checkLost();
    },
    onSuccess: (_, query) => {
      failed.delete(query.queryHash);
      checkLost();
    },
  }),
  mutationCache: new MutationCache({
    onError: toLogin,
    onSuccess: async () => refresh(),
  }),
  defaultOptions: {
    // The browser can be wrong about the network, and a paused request would say nothing.
    mutations: { networkMode: 'always' },
    queries: {
      networkMode: 'always',
      // Only a server that does not answer is worth another try.
      retry: (count, error) =>
        count < 2 &&
        error instanceof ApiError &&
        error.status === 0 &&
        !(error instanceof LateError),
    },
  },
});

// The part of a page that failed can go away with its page.
client
  .getQueryCache()
  .subscribe(({ type, query: { queryHash } }: { type: string; query: { queryHash: string } }) => {
    if (type === 'removed') {
      failed.delete(queryHash);
    }
    if (type === 'removed' || type === 'observerAdded' || type === 'observerRemoved') {
      checkLost();
    }
  });

/** While Docket does not answer, the page asks this often. */
const ASK_AGAIN = 5_000;
/** The browser connects again after a lost connection, but not after a refused one. */
const CONNECT_AGAIN = 2_000;

/** Loads what the page shows again after each change on the server and each new connection. */
export function followChanges(): () => void {
  let source: EventSource | undefined;
  let timer: number | undefined;
  let hasAsked = false;
  const follow = (): void => {
    void refresh();
  };
  const disconnect = (): void => {
    window.clearTimeout(timer);
    source?.close();
  };
  const connect = (): void => {
    const stream = new EventSource('/api/events');
    source = stream;
    stream.onopen = () => {
      hasAsked = false;
      follow();
    };
    stream.onmessage = follow;
    stream.onerror = () => {
      // The answer says whether Docket is there. Without a session, it leads to the login.
      // More of them would cancel each other.
      if (!hasAsked) {
        hasAsked = true;
        follow();
      }
      if (stream.readyState === EventSource.CLOSED) {
        timer = window.setTimeout(connect, CONNECT_AGAIN);
      }
    };
  };
  // Without HTTPS, a browser has only six connections to one address for all its pages. So a page
  // that nobody sees has none.
  const onSeen = (): void => {
    disconnect();
    if (!document.hidden) {
      hasAsked = false;
      connect();
    }
  };
  onSeen();
  document.addEventListener('visibilitychange', onSeen);
  window.addEventListener('offline', follow);
  window.addEventListener('online', follow);
  return () => {
    document.removeEventListener('visibilitychange', onSeen);
    window.removeEventListener('offline', follow);
    window.removeEventListener('online', follow);
    disconnect();
  };
}

/** The sort of a list as the address has it, for the server to check. */
export function sortIn(search: string): Record<string, string> {
  const params = new URLSearchParams(search);
  return Object.fromEntries(
    ['sort', 'descending'].flatMap((name) => {
      const value = params.get(name);
      return value === null ? [] : [[name, value]];
    }),
  );
}

const BOARD_FIELDS = ['priorities', 'categories', 'due', 'claim', 'group', 'sort', 'descending'];

/**
 * The filter, the columns and the sort that the address of a board has: in one order, each list
 * without spaces, and nothing for a sort that is ascending.
 */
export function boardIn(search: string): string {
  const params = new URLSearchParams(search);
  const own = BOARD_FIELDS.flatMap((name) => {
    const values = (params.get(name) ?? '').split(',').map((value) => value.trim());
    const value = values.filter((entry) => entry !== '').join(',');
    const isDefault = value === '' || (name === 'descending' && value === 'false');
    return isDefault ? [] : [[name, value]];
  });
  return new URLSearchParams(own).toString();
}

export const queries = {
  login: queryOptions({
    queryKey: ['login'],
    queryFn: async () => (await send('GET', '/api/login')) as LoginState,
  }),
  home: queryOptions({
    queryKey: ['home'],
    queryFn: async () => (await send('GET', '/api/home')) as Home,
    refetchInterval: 60_000,
  }),
  plan: queryOptions({
    queryKey: ['plan'],
    queryFn: async () => (await send('GET', '/api/plan')) as Plan,
    // A claim gets stale and a date comes without a change.
    refetchInterval: 60_000,
  }),
  about: queryOptions({
    queryKey: ['about'],
    queryFn: async () => (await send('GET', '/api/about')) as About,
  }),
  startable: queryOptions({
    queryKey: ['startable'],
    queryFn: async () => (await send('GET', '/api/startable')) as Startable,
  }),
  projects: queryOptions({
    queryKey: ['projects'],
    queryFn: async () => (await send('GET', '/api/projects')) as ProjectList,
  }),
  project: (key: string) =>
    queryOptions({
      queryKey: ['projects', key],
      queryFn: async () =>
        (await send('GET', `/api/projects/${encodeURIComponent(key)}`)) as ProjectPage,
    }),
  projectTasks: (key: string, milestone: number | undefined, hasAllDone: boolean) =>
    queryOptions({
      queryKey: ['project-tasks', key, milestone ?? null, hasAllDone],
      queryFn: async () => {
        const search = new URLSearchParams({
          ...(milestone === undefined ? {} : { milestone: String(milestone) }),
          ...(hasAllDone ? { done: 'all' } : {}),
        });
        const path = `/api/projects/${encodeURIComponent(key)}/tasks?${search.toString()}`;
        return (await send('GET', path)) as ProjectTasks;
      },
      // The page stays while it loads another part of the same project.
      placeholderData: (before) => (before?.key === key ? before : undefined),
      // A claim gets stale and a date comes without a change.
      refetchInterval: 60_000,
    }),
  task: (id: string) =>
    queryOptions({
      queryKey: ['tasks', id],
      queryFn: async () => (await send('GET', `/api/tasks/${encodeURIComponent(id)}`)) as Task,
    }),
  ideas: (state: string | null, limit: number) =>
    queryOptions({
      queryKey: ['ideas', state, limit],
      queryFn: async () => {
        const search = new URLSearchParams({
          ...(state === null ? {} : { state }),
          limit: String(limit),
        });
        return (await send('GET', `/api/ideas?${search.toString()}`)) as IdeaList;
      },
      // The ages go on.
      refetchInterval: 60_000,
    }),
  idea: (number: string) =>
    queryOptions({
      queryKey: ['idea', number],
      queryFn: async () =>
        (await send('GET', `/api/ideas/${encodeURIComponent(number)}`)) as IdeaPage,
    }),
  time: (search: string) =>
    queryOptions({
      queryKey: ['time', search],
      queryFn: async () =>
        (await send('GET', `/api/time${search === '' ? '' : `?${search}`}`)) as TimePage,
    }),
  board: (project: string | undefined, address: string, more: number) =>
    queryOptions({
      queryKey: ['board', project ?? '', address, more],
      queryFn: async () => {
        const path =
          project === undefined
            ? '/api/board'
            : `/api/projects/${encodeURIComponent(project)}/board`;
        const search = new URLSearchParams(address);
        if (more > 0) {
          search.set('more', String(more));
        }
        const query = search.toString();
        return (await send('GET', query === '' ? path : `${path}?${query}`)) as Board;
      },
      // The times of the cards go on.
      refetchInterval: 60_000,
    }),
  calendar: (search: string) =>
    queryOptions({
      queryKey: ['calendar', search],
      queryFn: async () =>
        (await send('GET', `/api/calendar${search === '' ? '' : `?${search}`}`)) as Calendar,
      // Today and the time of an open claim or timer go on.
      refetchInterval: 60_000,
    }),
  roadmap: queryOptions({
    queryKey: ['roadmap'],
    queryFn: async () => (await send('GET', '/api/roadmap')) as Roadmap,
    // Today goes on.
    refetchInterval: 60_000,
  }),
  find: (query: string, limit: number, isArchived: boolean) =>
    queryOptions({
      queryKey: ['find', query, limit, isArchived],
      queryFn: async () => {
        const kinds: Record<string, string> = isArchived
          ? { kinds: 'task,milestone,idea,archived_idea' }
          : {};
        const search = new URLSearchParams({ query, limit: String(limit), ...kinds });
        return (await send('GET', `/api/find?${search.toString()}`)) as FindPage;
      },
    }),
  /** `more` entries besides the first ones of a list, or of each column with finished tasks. */
  view: (number: string, more: number, sort: Record<string, string> = {}) =>
    queryOptions({
      queryKey: ['view', number, more, sort],
      queryFn: async () => {
        const search = new URLSearchParams({
          limit: String(FIRST_TASKS + more),
          more: String(more),
          ...sort,
        });
        const path = `/api/views/${encodeURIComponent(number)}?${search.toString()}`;
        return (await send('GET', path)) as ViewPage;
      },
      // The times of the cards go on.
      refetchInterval: 60_000,
    }),
  choices: (tasks: string[]) =>
    queryOptions({
      queryKey: ['choices', tasks],
      queryFn: async () => (await send('POST', '/api/tasks/choices', { tasks })) as TaskChoices,
      // The next dialog asks again.
      gcTime: 0,
    }),
  connections: queryOptions({
    queryKey: ['connections'],
    queryFn: async () => (await send('GET', '/api/connections')) as Connections,
    refetchInterval: 60_000,
  }),
  keys: queryOptions({
    queryKey: ['keys'],
    queryFn: async () => (await send('GET', '/api/keys')) as KeyList,
    refetchInterval: 60_000,
  }),
};
