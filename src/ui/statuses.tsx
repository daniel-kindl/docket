import { useMutation } from '@tanstack/react-query';
import { useRef, useState, type JSX } from 'react';
import type { ProjectStatus, Task } from '../shared/schemas.ts';
import { send } from './api.ts';
import { ChangeForm } from './edit.tsx';
import { CATEGORY_NAMES } from './format.ts';
import { ActorLabel, DialogButton, Field, FormEnd, SendForm } from './parts.tsx';
import { Section } from './structure.tsx';

/** The form of a status. To remove it needs a second step, with a target for its tasks. */
function EditStatus({
  path,
  status,
  close,
}: {
  path: string;
  status: ProjectStatus;
  close: () => void;
}): JSX.Element {
  const [isRemoved, setIsRemoved] = useState(false);
  const areaRef = useRef<HTMLDivElement>(null);
  const show = (removal: boolean): void => {
    setIsRemoved(removal);
    // The button that had the focus goes.
    areaRef.current?.focus();
  };
  const { name, position, tasks, targets, actions } = status;
  return (
    <div ref={areaRef} tabIndex={-1} className="status-steps">
      {isRemoved ? (
        <SendForm
          method="DELETE"
          path={path}
          label="Remove status"
          tone="danger"
          cancelLabel="Back"
          onCancel={() => {
            show(false);
          }}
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
      ) : (
        <>
          <p className="fact muted">
            Created by <ActorLabel actor={status.created_by} />
          </p>
          <ChangeForm
            save={async (changes) => send('PATCH', path, changes)}
            close={close}
            fields={[
              { name: 'name', label: 'Name', value: name, maxLength: 50 },
              { name: 'position', label: 'Place', value: String(position), type: 'number', min: 1 },
            ]}
          />
          {actions.includes('delete') && (
            <button
              type="button"
              className="button danger"
              onClick={() => {
                show(true);
              }}
            >
              Remove
            </button>
          )}
        </>
      )}
    </div>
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
    <Section title="Statuses">
      <div>
        {Object.entries(CATEGORY_NAMES).map(([category, label]) => {
          const own = statuses.filter((status) => status.category === category);
          return (
            <div key={category} className="status-line">
              <ul aria-label={label}>
                {own.map((status) => (
                  <li key={status.status}>
                    <DialogButton
                      label={status.name}
                      name={`Edit status ${status.name}`}
                      title={`Edit status ${status.name}`}
                      className="status-name"
                    >
                      {(close) => (
                        <EditStatus
                          path={`${path}/${status.status}`}
                          status={status}
                          close={close}
                        />
                      )}
                    </DialogButton>
                    {/* The first statuses are of Docket, and need no maker. Their form names it. */}
                    {status.created_by.kind !== 'system' && (
                      <ActorLabel actor={status.created_by} />
                    )}
                  </li>
                ))}
              </ul>
              {/* What the statuses are for, when their names do not say it. */}
              {own[0]?.name !== label && <span className="muted">{label}</span>}
            </div>
          );
        })}
        <DialogButton label="New status" title="New status">
          {(close) => (
            <SendForm path={path} label="Add status" onCancel={close} onDone={close}>
              <Field label="Name" name="name" maxLength={50} />
              <Field label="Beside" name="category">
                <select name="category" defaultValue="ready">
                  {Object.entries(CATEGORY_NAMES).map(([category, label]) => (
                    <option key={category} value={category}>
                      {label}
                    </option>
                  ))}
                </select>
              </Field>
            </SendForm>
          )}
        </DialogButton>
      </div>
    </Section>
  );
}

export function StatusForm({ task, close }: { task: Task; close: () => void }): JSX.Element {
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
