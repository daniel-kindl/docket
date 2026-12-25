import { useQuery } from '@tanstack/react-query';
import { useState, type JSX } from 'react';
import { Link, useLocation } from 'wouter';
import type { ProjectList } from '../shared/schemas.ts';
import { queries } from './api.ts';
import { DialogButton, Field, Pending, SendForm } from './parts.tsx';

function QuickTaskForm({
  data,
  error,
  close,
  onDone,
}: {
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
      path="/api/tasks"
      label="Create task"
      onCancel={close}
      onDone={(answer) => {
        onDone((answer as { id: string }).id);
      }}
    >
      <Field label="Title" name="title" maxLength={200} autoFocus />
      <Field label="Project" name="project">
        <select name="project" defaultValue={data.last_used ?? undefined}>
          {data.projects.map(({ key, name }) => (
            <option key={key} value={key}>
              {name}
            </option>
          ))}
        </select>
      </Field>
    </SendForm>
  );
}

/** The button for a new task in the head of the board of all projects. */
export function NewTaskOfAll(): JSX.Element {
  const { data, error } = useQuery(queries.projects);
  return (
    <DialogButton label="New task" title="New task" className="button main">
      {(close) => <QuickTaskForm data={data} error={error} close={close} onDone={close} />}
    </DialogButton>
  );
}

/** Creates a task from each page (SPEC.md, R-041). */
export function QuickTask(): JSX.Element {
  // The projects load with the page, so the form knows the last one when it opens.
  const { data, error } = useQuery(queries.projects);
  const [path] = useLocation();
  const [created, setCreated] = useState<{ id: string; path: string }>();
  // The message is over when the owner opens another page.
  if (created !== undefined && created.path !== path) {
    setCreated(undefined);
  }
  return (
    <>
      <DialogButton label="Add task" title="Add task" className="add" shortcut="N">
        {(close) => (
          <QuickTaskForm
            data={data}
            error={error}
            close={close}
            onDone={(id) => {
              setCreated({ id, path });
              close();
            }}
          />
        )}
      </DialogButton>
      <div role="status">
        {created !== undefined && <Link href={`/tasks/${created.id}`}>{created.id} created</Link>}
      </div>
    </>
  );
}
