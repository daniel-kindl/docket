import { useMutation } from '@tanstack/react-query';
import { useEffect, useRef, useState, type JSX, type ReactNode } from 'react';
import ReactMarkdown, { type Components } from 'react-markdown';
import type { Actor, OwnerAction, Task, TaskRow } from '../shared/schemas.ts';
import { send } from './api.ts';
import { actorName, formatDay, formatTime, PRIORITY_NAMES } from './format.ts';

// Actors: round for the owner, square for an agent, a gear for Docket.

export function ActorIcon({ actor }: { actor: Actor }): JSX.Element {
  const name = actorName(actor);
  switch (actor.kind) {
    case 'owner':
      return <span className="icon owner" role="img" aria-label={name} />;
    case 'agent':
      return (
        <span className="icon agent" role="img" aria-label={`Agent ${name}`}>
          {name.slice(0, 2).toUpperCase()}
        </span>
      );
    case 'system':
      return (
        <span className="icon system" role="img" aria-label={name}>
          <svg viewBox="0 0 20 20" aria-hidden="true">
            <circle cx="10" cy="10" r="3" />
            <path d="M10 2v3m0 10v3M2 10h3m10 0h3M4.3 4.3l2.2 2.2m7 7 2.2 2.2m0-11.4-2.2 2.2m-7 7-2.2 2.2" />
          </svg>
        </span>
      );
  }
}

export function ActorLabel({ actor }: { actor: Actor }): JSX.Element {
  return (
    <span className="actor">
      <ActorIcon actor={actor} />
      <span className="cut">
        {actorName(actor)}
        {actor.claim !== undefined && <span className="muted"> #{actor.claim}</span>}
      </span>
    </span>
  );
}

export function Time({ at }: { at: string }): JSX.Element {
  return <time dateTime={at}>{formatTime(at)}</time>;
}

// Text of the owner or an agent. It never runs a script and never loads anything.

function OutsideLink({
  href,
  children,
}: {
  href: string | undefined;
  children: ReactNode;
}): JSX.Element {
  return href === undefined || href === '' ? (
    <span>{children}</span>
  ) : (
    <a href={href} target="_blank" rel="noopener noreferrer">
      {children}
    </a>
  );
}

const MARKDOWN: Components = {
  a: ({ href, children }) => <OutsideLink href={href}>{children}</OutsideLink>,
  img: ({ src, alt }) => (
    <OutsideLink href={typeof src === 'string' ? src : undefined}>
      {alt === undefined || alt === '' ? 'Image' : alt}
    </OutsideLink>
  ),
  // The page has its own headings above this text.
  h1: ({ children }) => <h4>{children}</h4>,
  h2: ({ children }) => <h4>{children}</h4>,
  h3: ({ children }) => <h4>{children}</h4>,
};

export function Markdown({ text }: { text: string }): JSX.Element {
  return (
    <div className="prose">
      <ReactMarkdown components={MARKDOWN}>{text}</ReactMarkdown>
    </div>
  );
}

// Loading and errors

export function Pending({ error }: { error: Error | null }): JSX.Element {
  return error === null ? (
    <p className="pending muted" role="status">
      Loading
    </p>
  ) : (
    <p className="pending danger" role="alert">
      {error.message}
    </p>
  );
}

// Forms

export function Field({
  label,
  name,
  children,
  ...input
}: {
  label: string;
  name: string;
  children?: ReactNode;
} & JSX.IntrinsicElements['input']): JSX.Element {
  return (
    <label className="field">
      {label}
      {children ?? <input name={name} autoComplete="off" required {...input} />}
    </label>
  );
}

/** Sends the fields as they are. The server checks them and says what is wrong. */
export function SendForm({
  method = 'POST',
  path,
  label,
  onDone,
  onCancel,
  tone = 'main',
  children,
}: {
  method?: 'POST' | 'PATCH';
  path: string;
  label: string;
  onDone?: (answer: unknown) => void;
  onCancel?: () => void;
  tone?: 'main' | 'danger';
  children?: ReactNode;
}): JSX.Element {
  const formRef = useRef<HTMLFormElement>(null);
  const { mutate, isPending, error } = useMutation({
    mutationFn: async (body: unknown) => send(method, path, body),
    onSuccess: (answer) => {
      formRef.current?.reset();
      onDone?.(answer);
    },
  });
  return (
    <form
      ref={formRef}
      onSubmit={(event) => {
        event.preventDefault();
        mutate(Object.fromEntries(new FormData(event.currentTarget)));
      }}
    >
      {children}
      {error !== null && (
        <p className="danger" role="alert">
          {error.message}
        </p>
      )}
      <div className="buttons">
        <button type="submit" className={`button ${tone}`} disabled={isPending}>
          {label}
        </button>
        {onCancel !== undefined && (
          <button type="button" className="button" onClick={onCancel}>
            Cancel
          </button>
        )}
      </div>
    </form>
  );
}

/** A button that opens a dialog. The browser keeps the focus inside and returns it later. */
export function DialogButton({
  label,
  name = label,
  title,
  className = 'button',
  children,
}: {
  label: string;
  name?: string;
  title: string;
  className?: string;
  children: (close: () => void) => ReactNode;
}): JSX.Element {
  const [isOpen, setIsOpen] = useState(false);
  const dialogRef = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = dialogRef.current;
    if (isOpen && dialog?.open === false) {
      dialog.showModal();
    } else if (!isOpen) {
      dialog?.close();
    }
  }, [isOpen]);
  return (
    <>
      <button
        type="button"
        className={className}
        aria-label={name}
        onClick={() => {
          setIsOpen(true);
        }}
      >
        {label}
      </button>
      <dialog
        ref={dialogRef}
        aria-label={title}
        onClose={() => {
          setIsOpen(false);
        }}
      >
        {isOpen && (
          <>
            <h2>{title}</h2>
            {children(() => {
              setIsOpen(false);
            })}
          </>
        )}
      </dialog>
    </>
  );
}

// Tasks

/** What is special about a task. A normal task has none of these. */
export function TaskMarks({
  task: { priority, due, stale },
}: {
  task: Pick<TaskRow, 'priority' | 'due' | 'stale'>;
}): JSX.Element | null {
  if (priority === 'normal' && due === null && !stale) {
    return null;
  }
  return (
    <span className="marks muted">
      {stale && <span className="danger">Stale</span>}
      {priority !== 'normal' && <span>{PRIORITY_NAMES[priority]}</span>}
      {due !== null && <span>Due {formatDay(due)}</span>}
    </span>
  );
}

const ACTIONS: Record<OwnerAction, string> = { release: 'Move to Ready', complete: 'Complete' };

export function TaskActions({ task, onDone }: { task: Task; onDone?: () => void }): JSX.Element {
  const { mutate, isPending, error } = useMutation({
    mutationFn: async (action: OwnerAction) => send('POST', `/api/tasks/${task.id}/${action}`),
    onSuccess: () => onDone?.(),
  });
  return (
    <>
      {task.actions.map((action) => (
        <button
          key={action}
          type="button"
          className={task.category === 'done' ? 'button turn' : 'button'}
          disabled={isPending}
          onClick={() => {
            mutate(action);
          }}
        >
          {ACTIONS[action]}
        </button>
      ))}
      {error !== null && (
        <span className="danger" role="alert">
          {error.message}
        </span>
      )}
    </>
  );
}

/** What was handed over: who did it, who approved it, and how the owner can check it. */
export function Proof({ task }: { task: Task }): JSX.Element | null {
  const { handover } = task;
  if (handover === null) {
    return null;
  }
  const { by, revision, review, summary, how_to_check } = handover;
  return (
    <>
      <div className="facts">
        <ActorLabel actor={by} />
        <span className="fact">
          <span className="success">Approved</span> by {review.reviewer}{' '}
          <ActorLabel actor={review.by} />
        </span>
        <code>{revision}</code>
      </div>
      <Markdown text={summary} />
      <section>
        <h3>How to check</h3>
        <Markdown text={how_to_check} />
      </section>
    </>
  );
}
