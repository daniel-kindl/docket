import { QueryClientProvider } from '@tanstack/react-query';
import {
  lazy,
  StrictMode,
  Suspense,
  type ComponentType,
  type JSX,
  type LazyExoticComponent,
} from 'react';
import { createRoot } from 'react-dom/client';
import { Redirect, Route, Switch, useSearch } from 'wouter';
import { client } from './api.ts';
import { Shell } from './nav.tsx';
import { HomePage } from './pages/home.tsx';
import { LoginPage } from './pages/login.tsx';
import { SearchPage } from './pages/search.tsx';
import { TaskPage } from './pages/task.tsx';
import { Pending } from './parts.tsx';
import './styles.css';

/** A page with a chunk of its own, which the browser loads when the page opens. */
function lazyPage<Props extends object>(
  load: () => Promise<ComponentType<Props>>,
): LazyExoticComponent<ComponentType<Props>> {
  return lazy(async () => ({
    default: await load().catch((): ComponentType<Props> => {
      const error = new Error('Docket does not answer. Load the page again.');
      return () => <Pending error={error} />;
    }),
  }));
}

// The Inbox and a task open at once. The start does not wait for the rest.
const BoardPage = lazyPage(async () => (await import('./pages/board.tsx')).BoardPage);
const RoadmapPage = lazyPage(async () => (await import('./pages/roadmap.tsx')).RoadmapPage);
const CalendarPage = lazyPage(async () => (await import('./pages/calendar.tsx')).CalendarPage);
const ViewPage = lazyPage(async () => (await import('./pages/view.tsx')).ViewPage);
const DumpPage = lazyPage(async () => (await import('./pages/dump.tsx')).DumpPage);
const ProjectPage = lazyPage(async () => (await import('./pages/project.tsx')).ProjectPage);
const ProjectsPage = lazyPage(async () => (await import('./pages/projects.tsx')).ProjectsPage);
const SettingsPage = lazyPage(async () => (await import('./pages/settings.tsx')).SettingsPage);
const TimePage = lazyPage(async () => (await import('./pages/time.tsx')).TimePage);

/** An address of before, which a bookmark can have. */
function Moved({ to }: { to: string }): JSX.Element {
  const search = useSearch();
  return <Redirect to={search === '' ? to : `${to}?${search}`} replace />;
}

function App(): JSX.Element {
  return (
    <Switch>
      <Route path="/login">
        <LoginPage />
      </Route>
      <Route>
        <Shell>
          <Suspense fallback={<Pending error={null} />}>
            <Switch>
              <Route path="/">
                <HomePage />
              </Route>
              <Route path="/waiting/:id">{({ id }) => <HomePage opened={id} />}</Route>
              <Route path="/board">
                <BoardPage key="" />
              </Route>
              <Route path="/plan">
                <RoadmapPage />
              </Route>
              <Route path="/plan/calendar">
                <CalendarPage />
              </Route>
              <Route path="/roadmap">
                <Moved to="/plan" />
              </Route>
              <Route path="/calendar">
                <Moved to="/plan/calendar" />
              </Route>
              <Route path="/views/:number">
                {({ number }) => <ViewPage key={number} number={number} />}
              </Route>
              <Route path="/search">
                <SearchPage />
              </Route>
              <Route path="/dump">
                <DumpPage />
              </Route>
              <Route path="/dump/:number">{({ number }) => <DumpPage opened={number} />}</Route>
              <Route path="/projects">
                <ProjectsPage />
              </Route>
              <Route path="/projects/:key/board">
                {({ key }) => <BoardPage key={key} projectKey={key} />}
              </Route>
              <Route path="/projects/:key">
                {({ key }) => <ProjectPage key={key} projectKey={key} />}
              </Route>
              <Route path="/projects/:key/milestones">
                {({ key }) => <ProjectPage key={key} projectKey={key} tab="milestones" />}
              </Route>
              <Route path="/projects/:key/settings">
                {({ key }) => <ProjectPage key={key} projectKey={key} tab="settings" />}
              </Route>
              <Route path="/tasks/:id">{({ id }) => <TaskPage id={id} />}</Route>
              <Route path="/time">
                <TimePage />
              </Route>
              <Route path="/settings">
                <SettingsPage key="agents" tab="agents" />
              </Route>
              <Route path="/settings/connections">
                <SettingsPage key="connections" tab="connections" />
              </Route>
              <Route path="/settings/archive">
                <SettingsPage key="archive" tab="archive" />
              </Route>
              <Route path="/keys">
                <Moved to="/settings" />
              </Route>
              <Route>
                <p className="pending">There is no such page.</p>
              </Route>
            </Switch>
          </Suspense>
        </Shell>
      </Route>
    </Switch>
  );
}

// Only a secure address has workers. Without one, all but the share menu works.
if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('/worker.js', { type: 'module' }).catch(() => undefined);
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
