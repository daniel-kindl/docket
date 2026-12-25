// The only connection to the server. The UI draws the answers and has no rules of its own.
import { MutationCache, QueryCache, QueryClient, queryOptions } from '@tanstack/react-query';
import { navigate } from 'wouter/use-browser-location';
import type { Home, Key, Project, ProjectPage, Task } from '../shared/schemas.ts';

class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

export async function send(method: string, path: string, body?: unknown): Promise<unknown> {
  const response = await fetch(path, {
    method,
    ...(body === undefined
      ? {}
      : { body: JSON.stringify(body), headers: { 'content-type': 'application/json' } }),
  }).catch(() => {
    throw new ApiError(0, 'Docket does not answer.');
  });
  const answer: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    const { error } = (answer ?? {}) as { error?: { message: string } };
    throw new ApiError(response.status, error?.message ?? 'Docket does not answer.');
  }
  return answer;
}

function toLogin(error: Error): void {
  if (error instanceof ApiError && error.status === 401 && location.pathname !== '/login') {
    client.clear();
    navigate('/login');
  }
}

export const client: QueryClient = new QueryClient({
  queryCache: new QueryCache({ onError: toLogin }),
  mutationCache: new MutationCache({
    onError: toLogin,
    onSuccess: () => client.invalidateQueries(),
  }),
  defaultOptions: {
    // Only a server that does not answer is worth another try.
    queries: {
      retry: (count, error) => count < 2 && error instanceof ApiError && error.status === 0,
    },
  },
});

export const queries = {
  login: queryOptions({
    queryKey: ['login'],
    queryFn: async () => (await send('GET', '/api/login')) as { password_set: boolean },
  }),
  home: queryOptions({
    queryKey: ['home'],
    queryFn: async () => (await send('GET', '/api/home')) as Home,
    refetchInterval: 60_000,
  }),
  projects: queryOptions({
    queryKey: ['projects'],
    queryFn: async () => (await send('GET', '/api/projects')) as { projects: Project[] },
  }),
  project: (key: string) =>
    queryOptions({
      queryKey: ['projects', key],
      queryFn: async () =>
        (await send('GET', `/api/projects/${encodeURIComponent(key)}`)) as ProjectPage,
    }),
  task: (id: string) =>
    queryOptions({
      queryKey: ['tasks', id],
      queryFn: async () => (await send('GET', `/api/tasks/${encodeURIComponent(id)}`)) as Task,
    }),
  keys: queryOptions({
    queryKey: ['keys'],
    queryFn: async () => (await send('GET', '/api/keys')) as { keys: Key[] },
  }),
};
