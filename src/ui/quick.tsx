import { useQuery } from '@tanstack/react-query';
import { createContext, type JSX, type ReactNode } from 'react';
import { Link } from 'wouter';
import type { ProjectList } from '../shared/schemas.ts';
import { queries } from './api.ts';
import { CATEGORY_NAMES } from './format.ts';
import { Field, Pending, PriorityOptions, SendForm, useWhileShown } from './parts.tsx';

function StartChoice(): JSX.Element {
  return (
    <Field label="Starts in" name="column">
      <select name="column" defaultValue="ready">
        <option value="ready">{CATEGORY_NAMES.ready}</option>
        <option value="backlog">{CATEGORY_NAMES.backlog}</option>
      </select>
    </Field>
  );
}

/** Opens the dialog for a new task, which the frame has. */
export const WriteTaskContext = createContext<() => void>(() => undefined);

export function QuickTaskForm({
  data,
  error,
  close,
  onDone,
  path = '/api/tasks',
  draft,
  title,
  project,
  text,
  facts,
}: {
  /** Where the task is sent. */
  path?: string;
  /** Where the form keeps what is not sent. */
  draft?: string;
  /** The title that the form suggests. */
  title?: string;
  /** The project that the form suggests. Without it, the last one. */
  project?: string | null;
  /** The fields between the title and the project, and beside the project. */
  text?: ReactNode;
  facts?: ReactNode;
  data: ProjectList | undefined;
  error: Error | null;
  close: () => void;
  onDone: (id: string) => void;
}): JSX.Element {
  if (data === undefined) {
    return (
      <>
        <Pending error={error} />
        <div className="buttons">
          <button type="button" className="button" onClick={close}>
            Cancel
          </button>
        </div>
      </>
    );
  }
  if (data.projects.length === 0) {
    return (
      <>
        <p>No projects</p>
        <div className="buttons">
          <Link href="/projects" className="button main" onClick={close}>
            Open projects
          </Link>
          <button type="button" className="button" onClick={close}>
            Cancel
          </button>
        </div>
      </>
    );
  }
  return (
    <SendForm
      path={path}
      label="Create task"
      draft={draft}
      onCancel={close}
      onDone={(answer) => {
        onDone((answer as { id: string }).id);
      }}
    >
      <Field
        label="Title"
        name="title"
        placeholder="Title"
        maxLength={200}
        defaultValue={title}
        autoFocus
        data-first
      />
      {text}
      <div className="task-facts">
        <Field label="Project" name="project">
          <select
            name="project"
            defaultValue={
              // The project that the form suggests can be archived.
              data.projects.find(({ key }) => key === project)?.key ?? data.last_used ?? undefined
            }
          >
            {data.projects.map(({ key, name }) => (
              <option key={key} value={key}>
                {name}
              </option>
            ))}
          </select>
        </Field>
        {facts}
        <StartChoice />
      </div>
    </SendForm>
  );
}

/** Creates a task from each page (SPEC.md, R-041). */
export function QuickTask({
  close,
  onDone,
}: {
  close: () => void;
  onDone: (id: string) => void;
}): JSX.Element {
  // The projects load with the sidebar, so the form knows the last one when it opens.
  const { data, error } = useQuery(queries.projects);
  const end = useWhileShown(close);
  return (
    <QuickTaskForm
      data={data}
      error={error}
      close={close}
      draft="new task"
      onDone={(id) => {
        onDone(id);
        end();
      }}
      text={
        <Field label="Description" name="description">
          <textarea name="description" placeholder="Description" rows={4} maxLength={10_000} />
        </Field>
      }
      facts={
        <>
          <Field label="Priority" name="priority">
            <select name="priority" defaultValue="normal">
              <PriorityOptions />
            </select>
          </Field>
          <Field label="Due date" name="due" type="date" required={false} />
        </>
      }
    />
  );
}
