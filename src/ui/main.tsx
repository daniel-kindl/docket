import { QueryClientProvider, useMutation, useQuery } from '@tanstack/react-query';
import { StrictMode, useEffect, type JSX, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { Link, Route, Switch, useLocation } from 'wouter';
import { client, followChanges, queries, send } from './api.ts';
import { HomePage } from './pages/home.tsx';
import { KeysPage } from './pages/keys.tsx';
import { LoginPage } from './pages/login.tsx';
import { ProjectPage, ProjectsPage } from './pages/projects.tsx';
import { TaskPage } from './pages/task.tsx';
import { TimePage } from './pages/time.tsx';
import { QuickTask } from './quick.tsx';
import './styles.css';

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

function Shell({ children }: { children: ReactNode }): JSX.Element {
  const [path, navigate] = useLocation();
  const { data } = useQuery(queries.home);
  useEffect(followChanges, []);
  const logout = useMutation({
    mutationFn: async () => send('POST', '/api/logout'),
    onSuccess: () => {
      client.clear();
      navigate('/login');
    },
  });
  return (
    <div className="shell">
      <nav aria-label="Main">
        <div className="brand">Docket</div>
        <NavLink href="/" isCurrent={path === '/' || path.startsWith('/waiting/')}>
          <span>Waiting for you</span>
          {data !== undefined && data.waiting > 0 && <span className="count">{data.waiting}</span>}
        </NavLink>
        <NavLink href="/projects" isCurrent={path.startsWith('/projects')}>
          Projects
        </NavLink>
        <NavLink href="/time" isCurrent={path === '/time'}>
          Time
        </NavLink>
        <NavLink href="/keys" isCurrent={path === '/keys'}>
          Keys
        </NavLink>
        <QuickTask />
        {data?.login === true && (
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
      </nav>
      <main>{children}</main>
    </div>
  );
}

function App(): JSX.Element {
  return (
    <Switch>
      <Route path="/login">
        <LoginPage />
      </Route>
      <Route>
        <Shell>
          <Switch>
            <Route path="/">
              <HomePage />
            </Route>
            <Route path="/waiting/:id">{({ id }) => <HomePage opened={id} />}</Route>
            <Route path="/projects">
              <ProjectsPage />
            </Route>
            <Route path="/projects/:key">{({ key }) => <ProjectPage projectKey={key} />}</Route>
            <Route path="/tasks/:id">{({ id }) => <TaskPage id={id} />}</Route>
            <Route path="/time">
              <TimePage />
            </Route>
            <Route path="/keys">
              <KeysPage />
            </Route>
            <Route>
              <p className="pending">There is no such page.</p>
            </Route>
          </Switch>
        </Shell>
      </Route>
    </Switch>
  );
}

const root = document.getElementById('root');
if (root !== null) {
  createRoot(root).render(
    <StrictMode>
      <QueryClientProvider client={client}>
        <App />
      </QueryClientProvider>
    </StrictMode>,
  );
}
