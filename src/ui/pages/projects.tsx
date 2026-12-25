import { useQuery } from '@tanstack/react-query';
import type { JSX } from 'react';
import { Link, useLocation } from 'wouter';
import type { Deletion } from '../../shared/schemas.ts';
import { queries } from '../api.ts';
import { CATEGORY_NAMES } from '../format.ts';
import {
  ActorIcon,
  ActorLabel,
  DialogButton,
  Field,
  Pending,
  PriorityOptions,
  SendForm,
  TaskMarks,
  Time,
} from '../parts.tsx';

const DELETED_NAMES: Record<Deletion['kind'], string> = { task: 'Task' };

export function ProjectsPage(): JSX.Element {
  const { data, error } = useQuery(queries.projects);
  const [, navigate] = useLocation();
  return (
    <>
      <title>Projects · Docket</title>
      <header className="top">
        <h1>Projects</h1>
        <span className="space" />
        <DialogButton label="New project" title="New project">
          {(close) => (
            <SendForm
              path="/api/projects"
              label="Create project"
              onCancel={close}
              onDone={(answer) => {
                navigate(`/projects/${(answer as { key: string }).key}`);
              }}
            >
              <Field label="Name" name="name" maxLength={100} />
              <Field label="Key" name="key" maxLength={10} placeholder="HARB" />
            </SendForm>
          )}
        </DialogButton>
      </header>
      {data === undefined ? (
        <Pending error={error} />
      ) : data.projects.length === 0 ? (
        <p className="pending muted">No projects</p>
      ) : (
        <ul className="rows">
          {data.projects.map((project) => (
            <li key={project.key}>
              <Link href={`/projects/${project.key}`} className="row">
                <span className="muted id">{project.key}</span>
                <span className="strong wide">{project.name}</span>
                <span className="muted">{project.open_tasks} open</span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

export function ProjectPage({ projectKey }: { projectKey: string }): JSX.Element {
  const { data, error } = useQuery(queries.project(projectKey));
  if (data === undefined) {
    return <Pending error={error} />;
  }
  return (
    <>
      <title>{`${data.name} · Docket`}</title>
      <header className="top">
        <h1>{data.name}</h1>
        <span className="space" />
        <DialogButton label="New task" title="New task">
          {(close) => (
            <SendForm path="/api/tasks" label="Create task" onCancel={close} onDone={close}>
              <input type="hidden" name="project" value={data.key} />
              <Field label="Title" name="title" maxLength={200} />
              <Field label="Description" name="description">
                <textarea name="description" rows={8} maxLength={10_000} />
              </Field>
              <div className="pair">
                <Field label="Priority" name="priority">
                  <select name="priority" defaultValue="normal">
                    <PriorityOptions />
                  </select>
                </Field>
                <Field label="Due date" name="due" type="date" required={false} />
              </div>
            </SendForm>
          )}
        </DialogButton>
      </header>
      {data.tasks.length === 0 ? (
        <p className="pending muted">No tasks</p>
      ) : (
        <ul className="rows">
          {data.tasks.map((task) => (
            <li key={task.id}>
              <Link href={`/tasks/${task.id}`} className="row">
                <span className="muted id">{task.id}</span>
                <span className="strong wide">{task.title}</span>
                <TaskMarks task={task} />
                {task.holder !== null && <ActorIcon actor={task.holder} />}
                <span className="muted state">{CATEGORY_NAMES[task.category]}</span>
              </Link>
            </li>
          ))}
        </ul>
      )}
      {data.deleted.length > 0 && (
        <section>
          <h2 className="group">Deleted</h2>
          <ul className="rows" aria-label="Deleted">
            {data.deleted.map(({ number, kind, by, at }) => (
              <li key={number} className="row">
                <span className="wide">{DELETED_NAMES[kind]}</span>
                <ActorLabel actor={by} />
                <span className="muted">
                  <Time at={at} />
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </>
  );
}
