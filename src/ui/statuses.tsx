import { useMutation } from '@tanstack/react-query';
import { useState, type JSX } from 'react';
import type { ProjectStatus, Task } from '../shared/schemas.ts';
import { send } from './api.ts';
import { ChangeForm } from './edit.tsx';
import { CATEGORY_NAMES } from './format.ts';
import { ActorLabel, DialogButton, Field, FormEnd, SendForm } from './parts.tsx';

function StatusRow({ path, status }: { path: string; status: ProjectStatus }): JSX.Element {
  const { name, position, tasks, targets, actions } = status;
  const own = `${path}/${status.status}`;
  return (
    <li className="row status">
      <span className="strong wide">{name}</span>
      <ActorLabel actor={status.created_by} />
      <DialogButton label="Edit" name={`Edit status ${name}`} title={`Edit status ${name}`}>
        {(close) => (
          <ChangeForm
            path={own}
            close={close}
            fields={[
              { name: 'name', label: 'Name', value: name, maxLength: 50 },
              { name: 'position', label: 'Place', value: String(position), type: 'number', min: 1 },
            ]}
          />
        )}
      </DialogButton>
      {actions.includes('delete') && (
        <DialogButton label="Remove" name={`Remove status ${name}`} title={`Remove status ${name}`}>
          {(close) => (
            <SendForm
              method="DELETE"
              path={own}
              label="Remove status"
              tone="danger"
              cancelLabel="Back"
              onCancel={close}
              onDone={close}
            >
              {tasks > 0 && (
                <Field label="Move tasks to" name="target">
                  <select name="target">
                    {targets.map((target) => (
                      <option key={target.status} value={target.status}>
                        {target.name}
                      </option>
                    ))}
                  </select>
                </Field>
              )}
            </SendForm>
          )}
        </DialogButton>
      )}
    </li>
  );
}

/** The statuses of a project, in the order that the server gives. */
export function ProjectStatuses({
  project,
  statuses,
}: {
  project: string;
  statuses: ProjectStatus[];
}): JSX.Element {
  const path = `/api/projects/${project}/statuses`;
  return (
    <section aria-label="Statuses">
      <details className="statuses">
        <summary>Statuses</summary>
        <div className="heading">
          <DialogButton label="New status" title="New status">
            {(close) => (
              <SendForm path={path} label="Add status" onCancel={close} onDone={close}>
                <Field label="Category" name="category">
                  <select name="category">
                    {Object.entries(CATEGORY_NAMES).map(([category, label]) => (
                      <option key={category} value={category}>
                        {label}
                      </option>
                    ))}
                  </select>
                </Field>
                <Field label="Name" name="name" maxLength={50} />
              </SendForm>
            )}
          </DialogButton>
        </div>
        {Object.entries(CATEGORY_NAMES).map(([category, label]) => (
          <div key={category}>
            <h2 className="group muted">{label}</h2>
            <ul className="rows" aria-label={label}>
              {statuses
                .filter((status) => status.category === category)
                .map((status) => (
                  <StatusRow key={status.status} path={path} status={status} />
                ))}
            </ul>
          </div>
        ))}
      </details>
    </section>
  );
}

function StatusForm({ task, close }: { task: Task; close: () => void }): JSX.Element {
  const current = String(task.status.status);
  const [value, setValue] = useState(current);
  const { mutate, isPending, error } = useMutation({
    mutationFn: async (status: string) =>
      send('PATCH', `/api/tasks/${task.id}`, { changes: { status } }),
    onSuccess: close,
  });
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        if (value === current) {
          close();
        } else {
          mutate(value);
        }
      }}
    >
      <Field label="Status" name="status">
        <select
          name="status"
          value={value}
          onChange={({ target }) => {
            setValue(target.value);
          }}
        >
          {task.status_choices.map(({ status, name }) => (
            <option key={status} value={status}>
              {name}
            </option>
          ))}
        </select>
      </Field>
      <FormEnd label="Save" error={error} isPending={isPending} onCancel={close} />
    </form>
  );
}

/** Only for a task that can have another status in its category. */
export function ChangeStatus({ task }: { task: Task }): JSX.Element | null {
  return task.status_choices.length === 0 ? null : (
    <DialogButton label="Status" title={`Status of ${task.id}`}>
      {(close) => <StatusForm task={task} close={close} />}
    </DialogButton>
  );
}
