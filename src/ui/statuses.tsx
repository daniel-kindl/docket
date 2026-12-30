import { useRef, useState, type JSX } from 'react';
import type { ProjectStatus } from '../shared/schemas.ts';
import { send } from './api.ts';
import { ChangeForm } from './edit.tsx';
import { CATEGORY_NAMES } from './format.ts';
import { StatusCircle } from './icons.tsx';
import { ActorLabel, Dialog, DialogButton, Field, SendForm } from './parts.tsx';
import { Section } from './structure.tsx';

/** The form of a status. To remove it needs a second step, with a target for its tasks. */
function EditStatus({
  path,
  status,
  isRemoved,
  onStep,
  close,
}: {
  path: string;
  status: ProjectStatus;
  isRemoved: boolean;
  onStep: (isRemoved: boolean) => void;
  close: () => void;
}): JSX.Element {
  const areaRef = useRef<HTMLDivElement>(null);
  const [isSaving, setIsSaving] = useState(false);
  const show = (removal: boolean): void => {
    onStep(removal);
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
            <Field
              label={tasks === 1 ? 'Move its task to' : `Move its ${tasks} tasks to`}
              name="target"
            >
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
            save={async (changes) => {
              setIsSaving(true);
              return send('PATCH', path, changes).finally(() => {
                setIsSaving(false);
              });
            }}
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
              // The next step takes the form away, with what the owner wrote.
              disabled={isSaving}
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

function StatusRow({ path, status }: { path: string; status: ProjectStatus }): JSX.Element {
  const [isOpen, setIsOpen] = useState(false);
  const [isRemoved, setIsRemoved] = useState(false);
  const { name, category, created_by } = status;
  const change = (isNowOpen: boolean): void => {
    setIsOpen(isNowOpen);
    if (!isNowOpen) {
      setIsRemoved(false);
    }
  };
  return (
    <li>
      <div>
        <StatusCircle of={category} />
        <span className="strong">{name}</span>
        {/* What the status is for, when its name does not say it. */}
        {name !== CATEGORY_NAMES[category] && (
          <span className="muted">{CATEGORY_NAMES[category]}</span>
        )}
        {/* The first statuses are of Docket, and need no maker. Their form names it. */}
        {created_by.kind !== 'system' && <ActorLabel actor={created_by} />}
      </div>
      <button
        type="button"
        className="button quiet"
        aria-label={`Edit status ${name}`}
        onClick={() => {
          change(true);
        }}
      >
        Edit
      </button>
      <Dialog
        title={isRemoved ? `Remove ${name}?` : `Edit status ${name}`}
        isOpen={isOpen}
        onChange={change}
      >
        {(close) => (
          <EditStatus
            path={path}
            status={status}
            isRemoved={isRemoved}
            onStep={setIsRemoved}
            close={close}
          />
        )}
      </Dialog>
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
    <Section title="Statuses">
      <div>
        <ul className="lined" aria-label="Statuses">
          {statuses.map((status) => (
            <StatusRow key={status.status} path={`${path}/${status.status}`} status={status} />
          ))}
        </ul>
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
