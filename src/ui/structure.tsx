// What the pages of the projects and of one project share: to archive, to delete and what is deleted.
import { useMutation } from '@tanstack/react-query';
import type { JSX } from 'react';
import type { Deletion } from '../shared/schemas.ts';
import { send } from './api.ts';
import { ActorLabel, SendForm, Time } from './parts.tsx';

const DELETED_NAMES: Record<Deletion['kind'], string> = {
  task: 'Task',
  milestone: 'Milestone',
  project: 'Project',
  workspace: 'Workspace',
  view: 'View',
  idea: 'Idea',
  idea_file: 'File of an idea',
};

export function Deleted({ entries }: { entries: Deletion[] }): JSX.Element | null {
  return entries.length === 0 ? null : (
    <section>
      <h2 className="group">Deleted</h2>
      <ul className="rows" aria-label="Deleted">
        {entries.map(({ number, kind, by, at }) => (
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
  );
}

/** Archives or restores a project or a workspace with one click. */
export function ArchiveButton({
  path,
  archive,
  name,
}: {
  path: string;
  archive: boolean;
  name?: string;
}): JSX.Element {
  const { mutate, isPending, error } = useMutation({
    mutationFn: async () => send('PATCH', path, { archived: archive }),
  });
  const label = archive ? 'Archive' : 'Restore';
  return (
    <>
      <button
        type="button"
        className="button"
        aria-label={name === undefined ? undefined : `${label} ${name}`}
        disabled={isPending}
        onClick={() => {
          mutate();
        }}
      >
        {label}
      </button>
      {error !== null && (
        <span className="danger" role="alert">
          {error.message}
        </span>
      )}
    </>
  );
}

/** Asks before it deletes. */
export function DeleteForm({
  path,
  kind,
  close,
  onDone,
}: {
  path: string;
  kind: 'project' | 'workspace';
  close: () => void;
  onDone?: () => void;
}): JSX.Element {
  return (
    <SendForm
      method="DELETE"
      path={path}
      label={`Delete ${kind}`}
      tone="danger"
      cancelLabel="Back"
      onCancel={close}
      onDone={() => {
        close();
        onDone?.();
      }}
    />
  );
}
