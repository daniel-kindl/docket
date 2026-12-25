import { QueryClientProvider } from '@tanstack/react-query';
import { StrictMode, type JSX } from 'react';
import { createRoot } from 'react-dom/client';
import { Route, Switch } from 'wouter';
import { client } from './api.ts';
import { Shell } from './nav.tsx';
import { BoardPage } from './pages/board.tsx';
import { HomePage } from './pages/home.tsx';
import { KeysPage } from './pages/keys.tsx';
import { LoginPage } from './pages/login.tsx';
import { ProjectPage, ProjectsPage } from './pages/projects.tsx';
import { TaskPage } from './pages/task.tsx';
import { TimePage } from './pages/time.tsx';
import './styles.css';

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
              <BoardPage key="" />
            </Route>
            <Route path="/projects">
              <ProjectsPage />
            </Route>
            <Route path="/projects/:key/board">
              {({ key }) => <BoardPage key={key} projectKey={key} />}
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
