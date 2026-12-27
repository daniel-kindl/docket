import { QueryClientProvider } from '@tanstack/react-query';
import { lazy, StrictMode, Suspense, type JSX } from 'react';
import { createRoot } from 'react-dom/client';
import { Route, Switch } from 'wouter';
import { client } from './api.ts';
import { Shell } from './nav.tsx';
import { HomePage } from './pages/home.tsx';
import { KeysPage } from './pages/keys.tsx';
import { LoginPage } from './pages/login.tsx';
import { ProjectPage, ProjectsPage } from './pages/projects.tsx';
import { SearchPage } from './pages/search.tsx';
import { TaskPage } from './pages/task.tsx';
import { TimePage } from './pages/time.tsx';
import { Pending } from './parts.tsx';
import './styles.css';

// The board brings the library for dragging, so it has a chunk of its own.
const BoardPage = lazy(async () => {
  try {
    const board = await import('./pages/board.tsx');
    return { default: board.BoardPage };
  } catch {
    const error = new Error('Docket does not answer. Load the page again.');
    return { default: () => <Pending error={error} /> };
  }
});

const RoadmapPage = lazy(async () => {
  try {
    const roadmap = await import('./pages/roadmap.tsx');
    return { default: roadmap.RoadmapPage };
  } catch {
    const error = new Error('Docket does not answer. Load the page again.');
    return { default: () => <Pending error={error} /> };
  }
});

const CalendarPage = lazy(async () => {
  try {
    const calendar = await import('./pages/calendar.tsx');
    return { default: calendar.CalendarPage };
  } catch {
    const error = new Error('Docket does not answer. Load the page again.');
    return { default: () => <Pending error={error} /> };
  }
});

const ViewPage = lazy(async () => {
  try {
    const view = await import('./pages/view.tsx');
    return { default: view.ViewPage };
  } catch {
    const error = new Error('Docket does not answer. Load the page again.');
    return { default: () => <Pending error={error} /> };
  }
});

const DumpPage = lazy(async () => {
  try {
    const dump = await import('./pages/dump.tsx');
    return { default: dump.DumpPage };
  } catch {
    const error = new Error('Docket does not answer. Load the page again.');
    return { default: () => <Pending error={error} /> };
  }
});

const IdeaPage = lazy(async () => {
  try {
    const idea = await import('./pages/idea.tsx');
    return { default: idea.IdeaPage };
  } catch {
    const error = new Error('Docket does not answer. Load the page again.');
    return { default: () => <Pending error={error} /> };
  }
});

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
            <Route path="/board">
              <Suspense fallback={<Pending error={null} />}>
                <BoardPage key="" />
              </Suspense>
            </Route>
            <Route path="/roadmap">
              <Suspense fallback={<Pending error={null} />}>
                <RoadmapPage />
              </Suspense>
            </Route>
            <Route path="/calendar">
              <Suspense fallback={<Pending error={null} />}>
                <CalendarPage />
              </Suspense>
            </Route>
            <Route path="/views/:number">
              {({ number }) => (
                <Suspense fallback={<Pending error={null} />}>
                  <ViewPage key={number} number={number} />
                </Suspense>
              )}
            </Route>
            <Route path="/search">
              <SearchPage />
            </Route>
            <Route path="/dump">
              <Suspense fallback={<Pending error={null} />}>
                <DumpPage />
              </Suspense>
            </Route>
            <Route path="/dump/:number">
              {({ number }) => (
                <Suspense fallback={<Pending error={null} />}>
                  <IdeaPage key={number} number={number} />
                </Suspense>
              )}
            </Route>
            <Route path="/projects">
              <ProjectsPage />
            </Route>
            <Route path="/projects/:key/board">
              {({ key }) => (
                <Suspense fallback={<Pending error={null} />}>
                  <BoardPage key={key} projectKey={key} />
                </Suspense>
              )}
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
