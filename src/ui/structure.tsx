// What the pages of the projects, of one project and of the settings share.
import { useMutation } from '@tanstack/react-query';
import { useEffect, useRef, type JSX, type ReactNode, type RefObject } from 'react';
import { useLocation } from 'wouter';
import type { Deletion, Workspace } from '../shared/schemas.ts';
import { MOVES, send } from './api.ts';
import { MoreActions, type MenuItem } from './more-actions.tsx';
import { ChangeForm } from './edit.tsx';
import { ActorLabel, DialogButton, Field, SendForm, Time, useWhileShown } from './parts.tsx';

/** A link names a part of the page. It gets the focus, also when the page was open before. */
export function useNamed(partRef: RefObject<HTMLElement | null>, id: string | undefined): void {
  useEffect(() => {
    if (id === undefined) {
      return undefined;
    }
    let dialog: Element | null = null;
    const show = (): void => {
      dialog?.removeEventListener('close', show);
      // An open dialog keeps the focus, and gives it back when it closes.
      dialog = document.querySelector('dialog[open]');
      if (dialog !== null) {
        dialog.addEventListener('close', show);
      } else if (window.location.hash === `#${id}`) {
        partRef.current?.focus();
        partRef.current?.scrollIntoView({ block: 'center' });
      }
    };
    show();
    for (const move of MOVES) {
      window.addEventListener(move, show);
    }
    return () => {
      dialog?.removeEventListener('close', show);
      for (const move of MOVES) {
        window.removeEventListener(move, show);
      }
    };
  }, [partRef, id]);
}

/** A setting that is on or off. */
export function Switch({
  name,
  isOn,
  onChange,
}: {
  name: string;
  isOn: boolean;
  onChange: (isOn: boolean) => void;
}): JSX.Element {
  return (
    <button
      type="button"
      className="switch"
      role="switch"
      aria-checked={isOn}
      onClick={() => {
        onChange(!isOn);
      }}
    >
      {name}
    </button>
  );
}

/** A part of a page, with its name at the side. */
export function Section({
  title,
  id,
  headingRef,
  children,
}: {
  title: string;
  /** Where a link leads to. */
  id?: string;
  /** For a title that gets the focus. */
  headingRef?: RefObject<HTMLHeadingElement | null>;
  children: ReactNode;
}): JSX.Element {
  const partRef = useRef<HTMLElement>(null);
  useNamed(partRef, id);
  return (
    <section
      ref={partRef}
      id={id}
      tabIndex={id === undefined ? undefined : -1}
      className="part"
      aria-label={title}
    >
      <h2 ref={headingRef} tabIndex={headingRef === undefined ? undefined : -1}>
        {title}
      </h2>
      {children}
    </section>
  );
}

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
    <Section title="Deleted">
      <ul aria-label="Deleted">
        {entries.map(({ number, kind, by, at }) => (
          <li key={number}>
            <div>
              <span className="strong">{DELETED_NAMES[kind]}</span>
              <ActorLabel actor={by} />
            </div>
            <span>
              <Time at={at} />
            </span>
          </li>
        ))}
      </ul>
    </Section>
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
  typed,
  close,
  onDone,
}: {
  path: string;
  kind: 'project' | 'workspace';
  /** What the owner types first. The server compares it. */
  typed?: string;
  close: () => void;
  onDone?: () => void;
}): JSX.Element {
  return (
    <SendForm
      method="DELETE"
      path={path}
      label={`Delete ${kind}`}
      tone="danger"
      onCancel={close}
      onDone={() => {
        close();
        onDone?.();
      }}
    >
      {typed !== undefined && <Field label={`Type ${typed}`} name="key" autoComplete="off" />}
    </SendForm>
  );
}

/** What the owner can do with a workspace. One that is archived has its next step as a button. */
export function WorkspaceActions({ workspace }: { workspace: Workspace }): JSX.Element {
  const { name, position, actions } = workspace;
  const path = `/api/workspaces/${workspace.workspace}`;
  const { mutate, error } = useMutation({
    mutationFn: async () => send('PATCH', path, { archived: true }),
  });
  const items: MenuItem[] = [
    {
      label: 'Edit',
      title: `Edit ${name}`,
      dialog: (close) => (
        <ChangeForm
          save={async (changes) => send('PATCH', path, changes)}
          close={close}
          fields={[
            { name: 'name', label: 'Name', value: name, maxLength: 100 },
            { name: 'position', label: 'Place', value: String(position), type: 'number', min: 1 },
          ]}
        />
      ),
    },
    ...(actions.includes('archive')
      ? [
          {
            label: 'Archive',
            onSelect: () => {
              mutate();
            },
          },
        ]
      : []),
    ...(actions.includes('delete')
      ? [
          {
            label: 'Delete',
            title: `Delete ${name}?`,
            dialog: (close: () => void) => (
              <DeleteForm path={path} kind="workspace" close={close} />
            ),
          },
        ]
      : []),
  ];
  return (
    <>
      {error !== null && (
        <span className="danger" role="alert">
          {error.message}
        </span>
      )}
      {actions.includes('restore') && <ArchiveButton path={path} archive={false} name={name} />}
      <MoreActions name={`More actions of ${name}`} items={items} />
    </>
  );
}

export function ProjectForm({
  workspaces,
  onDone,
  onCancel,
}: {
  workspaces: Workspace[];
  onDone?: (key: string) => void;
  onCancel?: () => void;
}): JSX.Element {
  const end = useWhileShown((key: string) => onDone?.(key));
  return (
    <SendForm
      path="/api/projects"
      label="Create project"
      {...(onCancel !== undefined && { onCancel })}
      onDone={(answer) => {
        end((answer as { key: string }).key);
      }}
    >
      {workspaces.length === 1 && (
        <input type="hidden" name="workspace" value={workspaces[0]?.workspace} />
      )}
      {workspaces.length > 1 && (
        <Field label="Workspace" name="workspace">
          <select name="workspace">
            {workspaces.map(({ workspace, name }) => (
              <option key={workspace} value={workspace}>
                {name}
              </option>
            ))}
          </select>
        </Field>
      )}
      <Field label="Name" name="name" maxLength={100} />
      <Field label="Key" name="key" maxLength={10} placeholder="HARB" />
    </SendForm>
  );
}

/** Creates a project and opens it. */
export function NewProject({
  workspaces,
  className,
  onDone,
}: {
  workspaces: Workspace[];
  className: string;
  onDone?: (() => void) | undefined;
}): JSX.Element {
  const [, navigate] = useLocation();
  return (
    <DialogButton label="New project" title="New project" className={className}>
      {(close) => (
        <ProjectForm
          workspaces={workspaces}
          onCancel={close}
          onDone={(key) => {
            close();
            onDone?.();
            navigate(`/projects/${key}`);
          }}
        />
      )}
    </DialogButton>
  );
}
