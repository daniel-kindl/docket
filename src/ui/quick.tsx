import { useQuery } from '@tanstack/react-query';
import { useState, type JSX } from 'react';
import { Link, useLocation } from 'wouter';
import { queries } from './api.ts';
import { DialogButton, Field, Pending, SendForm } from './parts.tsx';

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
        {(close) =>
          data === undefined ? (
            <>
              <Pending error={error} />
              <div className="buttons">
                <button type="button" className="button" onClick={close}>
                  Cancel
                </button>
              </div>
            </>
          ) : data.projects.length === 0 ? (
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
          ) : (
            <SendForm
              path="/api/tasks"
              label="Create task"
              onCancel={close}
              onDone={(answer) => {
                setCreated({ id: (answer as { id: string }).id, path });
                close();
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
          )
        }
      </DialogButton>
      <div role="status">
        {created !== undefined && <Link href={`/tasks/${created.id}`}>{created.id} created</Link>}
      </div>
    </>
  );
}
