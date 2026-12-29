// The Inbox before the first task: the owner writes one, or takes a text for an agent.
import { useQuery } from '@tanstack/react-query';
import { use, useState, type JSX, type ReactNode, type RefObject } from 'react';
import { Link } from 'wouter';
import type { Home, ProjectList } from '../shared/schemas.ts';
import { queries } from './api.ts';
import { CopyField } from './copy.tsx';
import { GITHUB_PROBLEMS } from './format.ts';
import { Pending, SendForm } from './parts.tsx';
import { SayContext } from './say.ts';
import { ProjectForm } from './structure.tsx';

function FirstTask({
  projects,
  last,
}: {
  projects: ProjectList['projects'];
  last: string;
}): JSX.Element {
  const say = use(SayContext);
  const [chosen, setChosen] = useState(last);
  const name = projects.find(({ key }) => key === chosen)?.name ?? '';
  return (
    <>
      <SendForm
        path="/api/tasks"
        label="Create task"
        onDone={(answer) => {
          const { id } = answer as { id: string };
          say(`${id} created`, `/tasks/${id}`);
        }}
      >
        <input
          name="title"
          aria-label="Title"
          placeholder="Title of the task"
          maxLength={200}
          autoComplete="off"
          required
        />
        <select
          name="project"
          aria-label="Project"
          value={chosen}
          onChange={({ currentTarget }) => {
            setChosen(currentTarget.value);
          }}
        >
          {projects.map(({ key, name: label }) => (
            <option key={key} value={key}>
              {label}
            </option>
          ))}
        </select>
      </SendForm>
      <h2>Let an agent plan it</h2>
      <CopyField
        key={chosen}
        label="Text for an agent"
        value={`Use docket-plan: plan the next milestone of ${name}.`}
      />
    </>
  );
}

function Row({ name, children }: { name: string; children: ReactNode }): JSX.Element {
  return (
    <li>
      <h3>{name}</h3>
      {children}
    </li>
  );
}

function Connections({ home, projects }: { home: Home; projects: number }): JSX.Element {
  const keys = useQuery(queries.keys).data?.keys.filter(({ revoked_at }) => revoked_at === null);
  const { github, notifications } = home;
  return (
    <section>
      <h2>Connections</h2>
      <ul className="first-connections" aria-label="Connections">
        <Row name="Agents">
          {home.has_keys ? (
            <span className="muted">
              {keys !== undefined && `${keys.length} ${keys.length === 1 ? 'key' : 'keys'}`}
            </span>
          ) : (
            <Link href="/settings" className="button">
              Connect an agent
            </Link>
          )}
        </Row>
        <Row name="Projects">
          <span className="muted">{projects}</span>
        </Row>
        <Row name="Notifications">
          <span className={notifications === 'failed' ? 'danger' : 'muted'}>
            {{ on: 'On', off: 'Off', failed: 'ntfy did not take the last message' }[notifications]}
          </span>
        </Row>
        <Row name="GitHub">
          <span className={github === null || github === 'missing' ? 'muted' : 'danger'}>
            {github === null ? 'No problem' : GITHUB_PROBLEMS[github]}
          </span>
        </Row>
      </ul>
    </section>
  );
}

export function First({
  home,
  headingRef,
}: {
  home: Home;
  headingRef?: RefObject<HTMLHeadingElement | null>;
}): JSX.Element {
  const { data, error } = useQuery(queries.projects);
  if (data === undefined) {
    return <Pending error={error} />;
  }
  const { projects, workspaces, last_used } = data;
  const [first] = projects;
  return (
    <div className="first">
      <section className={first === undefined ? undefined : 'first-task'}>
        <h2 className="title" ref={headingRef} tabIndex={-1}>
          {first === undefined ? 'Create your first project' : 'What should the agents do first?'}
        </h2>
        {first === undefined ? (
          <ProjectForm workspaces={workspaces} />
        ) : (
          <FirstTask projects={projects} last={last_used ?? first.key} />
        )}
      </section>
      <Connections home={home} projects={projects.length} />
    </div>
  );
}
