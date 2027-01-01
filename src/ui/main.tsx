import { QueryClientProvider } from '@tanstack/react-query';
import { StrictMode, type ComponentType, type JSX } from 'react';
import { createRoot } from 'react-dom/client';
import { Redirect, Route, Switch, useSearch } from 'wouter';
import { client } from './api.ts';
// It follows each move from the start, also before a page with a way back opens.
import './before.ts';
import { chunk } from './chunk.tsx';
import { Shell } from './nav.tsx';
import { LoginPage } from './pages/login.tsx';
import './styles.css';

// The start does not wait for the pages that are not open.
const PlanPage = chunk('plan', async () => (await import('./pages/plan.tsx')).PlanPage);
const HomePage = chunk('inbox', async () => (await import('./pages/home.tsx')).HomePage);
const BoardPage = chunk('board', async () => (await import('./pages/board.tsx')).BoardPage);
const MorePage = chunk('more', async () => (await import('./pages/more.tsx')).MorePage);
const RoadmapPage = chunk('roadmap', async () => (await import('./pages/roadmap.tsx')).RoadmapPage);
const CalendarPage = chunk(
  'calendar',
  async () => (await import('./pages/calendar.tsx')).CalendarPage,
);
const ViewPage = chunk('view', async () => (await import('./pages/view.tsx')).ViewPage);
const DumpPage = chunk('dump', async () => (await import('./pages/dump.tsx')).DumpPage);
const ProjectPage = chunk('project', async () => (await import('./pages/project.tsx')).ProjectPage);
const ProjectSettingsPage = chunk(
  'project-settings',
  async () => (await import('./pages/project-settings.tsx')).ProjectSettingsPage,
);
const ProjectsPage = chunk(
  'projects',
  async () => (await import('./pages/projects.tsx')).ProjectsPage,
);
const SearchPage = chunk('search', async () => (await import('./pages/search.tsx')).SearchPage);
const AboutPage = chunk('about', async () => (await import('./pages/about.tsx')).AboutPage);
const SettingsPage = chunk(
  'settings',
  async () => (await import('./pages/settings.tsx')).SettingsPage,
);
const WorkPage = chunk('work', async () => (await import('./pages/work.tsx')).WorkPage);
const loadTask = async (): Promise<ComponentType<{ id: string }>> =>
  (await import('./pages/task.tsx')).TaskPage;
const TaskPage = chunk('task', loadTask);
const TimePage = chunk('time', async () => (await import('./pages/time.tsx')).TimePage);

/** An address of before, which a bookmark can have. */
function Moved({ to, part }: { to: string; part?: string }): JSX.Element {
  const search = useSearch();
  const query = search === '' ? '' : `?${search}`;
  return <Redirect to={`${to}${query}${part ?? location.hash}`} replace />;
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
              <PlanPage />
            </Route>
            <Route path="/inbox">
              <HomePage />
            </Route>
            <Route path="/waiting/:id">
              <HomePage />
            </Route>
            <Route path="/work">
              <WorkPage />
            </Route>
            <Route path="/about">
              <AboutPage />
            </Route>
            <Route path="/more">
              <MorePage />
            </Route>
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
              {({ key }) => <Moved to={`/projects/${key}`} />}
            </Route>
            <Route path="/projects/:key/settings">
              {({ key }) => <ProjectSettingsPage key={key} projectKey={key} />}
            </Route>
            <Route path="/tasks/:id">{({ id }) => <TaskPage id={id} />}</Route>
            <Route path="/time">
              <TimePage />
            </Route>
            <Route path="/settings">
              <SettingsPage />
            </Route>
            <Route path="/settings/connections">
              <Moved to="/settings" part="#connections" />
            </Route>
            <Route path="/settings/archive">
              <Moved to="/settings" part="#archive" />
            </Route>
            <Route path="/keys">
              <Moved to="/settings" />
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

// Most ways lead to a task, so its page is there before the owner opens one.
loadTask().catch(() => undefined);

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
