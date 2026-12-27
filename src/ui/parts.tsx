import { useMutation } from '@tanstack/react-query';
import { useEffect, useRef, useState, type JSX, type ReactNode, type RefObject } from 'react';
import { fromMarkdown } from 'mdast-util-from-markdown';
import { Link } from 'wouter';
import ReactMarkdown, { type Components } from 'react-markdown';
import type {
  Added,
  RelatedIdea,
  Actor,
  LinkedTask,
  OwnerAction,
  OwnerForm,
  Priority,
  PullRequest,
  Question,
  Reasoned,
  Step,
  Task,
  IdeaLink,
  TaskLink,
  TaskRow,
} from '../shared/schemas.ts';
import { send } from './api.ts';
import {
  actorName,
  formatDay,
  formatTime,
  NOTIFICATION_NAMES,
  PRIORITY_NAMES,
  PULL_CHECKS,
  PULL_STATES,
  PULL_WARNINGS,
  IDEA_STATE_NAMES,
} from './format.ts';
import { Icon } from './icons.tsx';
import antigravity from './logos/antigravity.png';
import claude from './logos/claude.svg';
import codex from './logos/codex.svg';

// Actors: round for the owner, a square with the logo for an agent, a gear for Docket.

/** The product of an agent, by the name that the owner gave its key. */
const LOGOS = [
  { words: /claude/i, image: claude },
  { words: /codex/i, image: codex },
  { words: /antigravity|(?:^|[^a-z])agy(?![a-z])/i, image: antigravity },
];

export function ActorIcon({ actor }: { actor: Actor }): JSX.Element {
  const name = actorName(actor);
  const logo = LOGOS.find(({ words }) => words.test(name))?.image;
  switch (actor.kind) {
    case 'owner':
      return <span className="icon owner" role="img" aria-label={name} />;
    case 'agent':
      return (
        <span className="icon agent" role="img" aria-label={`Agent ${name}`}>
          {logo === undefined ? name.slice(0, 2).toUpperCase() : <img src={logo} alt="" />}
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

export function OutsideLink({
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

/** At the start of a text, these would make a list, a quote or a heading of it. */
const BLOCK = /^(?=[#>+-]|\*\s)/;

const withoutBlock = (text: string): string =>
  text.replace(BLOCK, '\\').replace(/^(\d+)([.)])/, '$1\\$2');

/** Markdown inside a heading: words only, with no blocks. */
export function Inline({
  text,
  definitions = '',
}: {
  text: string;
  /** Where the reference links of the text lead. */
  definitions?: string;
}): JSX.Element {
  return (
    <ReactMarkdown
      components={{ ...MARKDOWN, p: ({ children }) => <>{children}</> }}
      allowedElements={['p', 'a', 'code', 'em', 'strong', 'img']}
      unwrapDisallowed
    >
      {`${text}\n\n${definitions}`}
    </ReactMarkdown>
  );
}

/** The first words of a Markdown text without its marks, for a list. */
export function PlainText({ text }: { text: string }): JSX.Element | null {
  return text === '' ? null : (
    <span className="excerpt muted">
      <ReactMarkdown
        components={{ img: ({ alt }) => <>{alt}</> }}
        allowedElements={['img']}
        unwrapDisallowed
      >
        {withoutBlock(text)}
      </ReactMarkdown>
    </span>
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

/** The years that a date can have. Without these, a browser takes a year with five digits. */
const DATE_LIMITS: Partial<Record<string, { min: string; max: string }>> = {
  date: { min: '0001-01-01', max: '9999-12-31' },
  'datetime-local': { min: '0001-01-01T00:00', max: '9999-12-31T23:59' },
};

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
      {children ?? (
        <input
          name={name}
          autoComplete="off"
          required
          {...DATE_LIMITS[input.type ?? '']}
          {...input}
        />
      )}
    </label>
  );
}

export function PriorityOptions(): JSX.Element {
  return (
    <>
      {Object.entries(PRIORITY_NAMES).map(([priority, label]) => (
        <option key={priority} value={priority}>
          {label}
        </option>
      ))}
    </>
  );
}

/** What went wrong, and the buttons of a form. */
export function FormEnd({
  label,
  error,
  isPending,
  onCancel,
  cancelLabel = 'Cancel',
  tone = 'main',
  children,
}: {
  label: string;
  error: Error | null;
  isPending: boolean;
  onCancel?: (() => void) | undefined;
  cancelLabel?: string | undefined;
  tone?: 'main' | 'danger' | undefined;
  /** More about the error. */
  children?: ReactNode;
}): JSX.Element {
  return (
    <>
      {error !== null && (
        <>
          <p className="danger" role="alert">
            {error.message}
          </p>
          {children}
        </>
      )}
      <div className="buttons">
        <button type="submit" className={`button ${tone}`} disabled={isPending}>
          {label}
        </button>
        {onCancel !== undefined && (
          <button type="button" className="button" onClick={onCancel}>
            {cancelLabel}
          </button>
        )}
      </div>
    </>
  );
}

/** Sends the fields as they are. The server checks them and says what is wrong. */
export function SendForm({
  method = 'POST',
  path,
  label,
  onDone,
  onCancel,
  cancelLabel,
  tone,
  children,
}: {
  method?: 'POST' | 'PATCH' | 'DELETE';
  path: string;
  label: string;
  onDone?: (answer: unknown) => void;
  onCancel?: () => void;
  cancelLabel?: string;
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
      <FormEnd
        label={label}
        error={error}
        isPending={isPending}
        onCancel={onCancel}
        cancelLabel={cancelLabel}
        tone={tone}
      />
    </form>
  );
}

/** A dialog that is open while the page says so. The browser keeps the focus inside. */
export function Dialog({
  title,
  isOpen,
  onChange,
  children,
}: {
  title: string;
  isOpen: boolean;
  /** Also when the browser closes it, for example with Escape. */
  onChange: (isOpen: boolean) => void;
  children: (close: () => void) => ReactNode;
}): JSX.Element {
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
    <dialog
      ref={dialogRef}
      aria-label={title}
      onClose={({ currentTarget }) => {
        // The event comes late, so the dialog can be open again.
        onChange(currentTarget.open);
      }}
    >
      {isOpen && (
        <>
          <h2>{title}</h2>
          {children(() => {
            onChange(false);
          })}
        </>
      )}
    </dialog>
  );
}

/** Alt and this letter open a dialog, when no other one is open. */
export function useShortcut(letter: string, onOpen: () => void): void {
  useEffect(() => {
    const open = (event: KeyboardEvent): void => {
      const { altKey, ctrlKey, metaKey, shiftKey, code, target } = event;
      // The code, because Alt changes the letter on some keyboards.
      if (!altKey || ctrlKey || metaKey || shiftKey || code !== `Key${letter}`) {
        return;
      }
      const hasDialog = document.querySelector('dialog[open]') !== null;
      if (event.repeat) {
        // The shortcut is still down, and must not write into the field that has the focus now.
        if (hasDialog) {
          event.preventDefault();
        }
        return;
      }
      // In a text field, the same keys can write a letter.
      if (target instanceof Element && target.matches('input, textarea, select')) {
        return;
      }
      event.preventDefault();
      if (!hasDialog) {
        onOpen();
      }
    };
    window.addEventListener('keydown', open);
    return () => {
      window.removeEventListener('keydown', open);
    };
  }, [letter, onOpen]);
}

/** A button that opens a dialog. The focus returns to it later. */
export function DialogButton({
  label,
  name,
  title,
  className = 'button',
  children,
}: {
  label: ReactNode;
  /** What the button is called, when its label does not say it. */
  name?: string;
  title: string;
  className?: string;
  children: (close: () => void) => ReactNode;
}): JSX.Element {
  const [isOpen, setIsOpen] = useState(false);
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
      <Dialog title={title} isOpen={isOpen} onChange={setIsOpen}>
        {children}
      </Dialog>
    </>
  );
}

// Tasks

/** Bars and a word. A task with the usual priority has no mark. */
export function PriorityMark({ priority }: { priority: Priority }): JSX.Element | null {
  return priority === 'normal' ? null : (
    <span className={`priority ${priority}`}>
      <Icon name="priority" />
      {PRIORITY_NAMES[priority]}
    </span>
  );
}

/** How far the work is, from Ready to Done. The words next to it say the same. */
export function Progress({ steps }: { steps: Step[] }): JSX.Element {
  return (
    <span className="way" aria-hidden="true">
      {steps
        .filter(({ category }) => category !== 'backlog' && category !== 'completed')
        .map(({ category, state }) => (
          <span key={category} className={state} />
        ))}
    </span>
  );
}

/** What is special about a task. A normal task has none of these. */
export function TaskMarks({
  task: { priority, due, stale, blocked, needs_you },
}: {
  task: Pick<TaskRow, 'priority' | 'due' | 'stale' | 'blocked' | 'needs_you'>;
}): JSX.Element | null {
  if (priority === 'normal' && due === null && !stale && !blocked && !needs_you) {
    return null;
  }
  return (
    <span className="marks muted">
      {needs_you && <span className="attention">Needs you</span>}
      {stale && <span className="danger">Stale</span>}
      {blocked && <span className="strong">Blocked</span>}
      {priority !== 'normal' && <span>{PRIORITY_NAMES[priority]}</span>}
      {due !== null && <span>Due {formatDay(due)}</span>}
    </span>
  );
}

/** A task in one line, with its marks. */
export function TaskRowContent({
  task,
  withMilestone = false,
}: {
  task: TaskRow;
  /** For a list, which has the milestone as a field. */
  withMilestone?: boolean;
}): JSX.Element {
  return (
    <>
      <span className="muted id">{task.id}</span>
      <span className="strong wide">{task.title}</span>
      <TaskMarks task={task} />
      {withMilestone && task.milestone !== null && (
        <span className="muted goal">{task.milestone.name}</span>
      )}
      {task.holder !== null && <ActorIcon actor={task.holder} />}
      <span className="muted state">{task.status.name}</span>
    </>
  );
}

export function TaskList({ tasks }: { tasks: TaskRow[] }): JSX.Element {
  return (
    <ul className="rows">
      {tasks.map((task) => (
        <li key={task.id}>
          <Link href={`/tasks/${task.id}`} className="row">
            <TaskRowContent task={task} />
          </Link>
        </li>
      ))}
    </ul>
  );
}

/** How many tasks a long list shows at first, and adds on request. */
export const FIRST_TASKS = 50;

/** The most that one answer of the server has. */
export const MOST_TASKS = 1_000;

const TEXT_CHANGES = {
  before_handover: 'An agent changed the title or the description',
  after_handover: 'An agent changed the title or the description after the hand-over',
};

/** An agent can change the goal of a task that the owner accepts, so the owner must see it. */
export function TextChange({ task }: { task: Task }): JSX.Element | null {
  return task.text_changed === null ? null : (
    <p className="strong">{TEXT_CHANGES[task.text_changed]}</p>
  );
}

/** Who cancelled or reopened a task, and why. */
export function Reason({ label, value }: { label: string; value: Reasoned }): JSX.Element {
  return (
    <>
      <span className="fact muted">
        {label} by <ActorLabel actor={value.by} /> <Time at={value.at} />
      </span>
      <Markdown text={value.reason} />
    </>
  );
}

/** The pull requests of a task, with what changed after the hand-over. */
export function PullRequests({ pulls }: { pulls: PullRequest[] }): JSX.Element | null {
  return pulls.length === 0 ? null : (
    <ul className="links pulls" aria-label="Pull requests">
      {pulls.map(({ url, name, title, state, checks, head, warnings }) => (
        <li key={url}>
          <OutsideLink href={url}>{name}</OutsideLink> {title}
          <span className="facts muted">
            <span>{PULL_STATES[state]}</span>
            <span>{PULL_CHECKS[checks]}</span>
            <code>{head.slice(0, 7)}</code>
          </span>
          {warnings.map((warning) => (
            <div key={warning} className="danger">
              {PULL_WARNINGS[warning]}
            </div>
          ))}
        </li>
      ))}
    </ul>
  );
}

/** Asks first, and then deletes a part of a task or of an item. */
export function DeletePart({
  path,
  label,
  name,
  onDone,
}: {
  path: string;
  label: string;
  name: string;
  onDone?: () => void;
}): JSX.Element {
  return (
    <DialogButton label="Delete" name={`${label} ${name}`} title={`${label} ${name}`}>
      {(close) => (
        <SendForm
          method="DELETE"
          path={path}
          label={label}
          tone="danger"
          cancelLabel="Back"
          onCancel={close}
          onDone={() => {
            close();
            onDone?.();
          }}
        />
      )}
    </DialogButton>
  );
}

/** An image of a task or of an item. */
interface Shown {
  file: number;
  name: string;
  preview: boolean;
  width: number | null;
  height: number | null;
}

/** The images of a task or an item. A click opens the original. */
export function Images<One extends Shown>({
  images,
  path = '/api/files',
  children,
}: {
  images: One[];
  /** Where their originals and previews are. */
  path?: string;
  /** What comes below an image. */
  children?: (image: One) => ReactNode;
}): JSX.Element | null {
  return images.length === 0 ? null : (
    <ul className="images" aria-label="Images">
      {images.map((image) => (
        <li key={image.file}>
          <a href={`${path}/${image.file}`} target="_blank" rel="noopener noreferrer">
            {image.preview ? (
              <img
                src={`${path}/${image.file}/preview`}
                alt={image.name}
                width={image.width ?? undefined}
                height={image.height ?? undefined}
                loading="lazy"
              />
            ) : (
              image.name
            )}
          </a>
          {children?.(image)}
        </li>
      ))}
    </ul>
  );
}

const ACTIONS: Record<OwnerAction, string> = {
  release: 'Move to Ready',
  complete: 'Complete',
  reopen: 'Reopen',
};

const FORMS: Record<
  OwnerForm,
  { path: string; label: string; field: string; name: string; isRequired: boolean }
> = {
  send_back: {
    path: 'send-back',
    label: 'Send back',
    field: 'Comment',
    name: 'comment',
    isRequired: true,
  },
  cancel: {
    path: 'cancel',
    label: 'Cancel task',
    field: 'Reason',
    name: 'reason',
    isRequired: false,
  },
};

/** The entries that are not needed often. The caller closes it, and Escape or a click elsewhere. */
function MoreActions({
  buttonRef,
  className,
  children,
}: {
  className: string;
  buttonRef: RefObject<HTMLButtonElement | null>;
  children: (close: () => void) => ReactNode;
}): JSX.Element {
  const areaRef = useRef<HTMLDivElement>(null);
  const [isOpen, setIsOpen] = useState(false);
  useEffect(() => {
    if (!isOpen) {
      return undefined;
    }
    const closeOutside = ({ target }: Event): void => {
      if (target instanceof Node && areaRef.current?.contains(target) !== true) {
        setIsOpen(false);
      }
    };
    const closeOnEscape = ({ key }: KeyboardEvent): void => {
      if (key === 'Escape') {
        setIsOpen(false);
        buttonRef.current?.focus();
      }
    };
    document.addEventListener('pointerdown', closeOutside);
    document.addEventListener('focusin', closeOutside);
    document.addEventListener('keydown', closeOnEscape);
    return () => {
      document.removeEventListener('pointerdown', closeOutside);
      document.removeEventListener('focusin', closeOutside);
      document.removeEventListener('keydown', closeOnEscape);
    };
  }, [isOpen, buttonRef]);
  return (
    <div className={`more-actions ${className}`} ref={areaRef}>
      <button
        ref={buttonRef}
        type="button"
        className="button quiet"
        aria-label="More actions"
        aria-expanded={isOpen}
        onClick={() => {
          setIsOpen(!isOpen);
        }}
      >
        <Icon name="more" />
      </button>
      {isOpen && (
        <div className="popup">
          {children(() => {
            setIsOpen(false);
          })}
        </div>
      )}
    </div>
  );
}

/**
 * What the owner can do with a task. With a menu, only the next steps are buttons: to accept or to
 * send back a Done task, and to reopen a cancelled one.
 */
export function TaskActions({
  task,
  onDone,
  withMenu = false,
}: {
  task: Task;
  onDone?: () => void;
  withMenu?: boolean;
}): JSX.Element {
  const moreRef = useRef<HTMLButtonElement>(null);
  const [form, setForm] = useState<OwnerForm>();
  const { mutate, isPending, error } = useMutation({
    mutationFn: async (action: OwnerAction) => send('POST', `/api/tasks/${task.id}/${action}`),
    onSuccess: () => onDone?.(),
  });
  const isNext = (name: OwnerAction | OwnerForm): boolean =>
    !withMenu || name === 'reopen' || (task.category === 'done' && name !== 'cancel');
  const actionButton = (action: OwnerAction, close?: () => void): JSX.Element => (
    <button
      key={action}
      type="button"
      className={task.category === 'done' ? 'button main' : 'button'}
      disabled={isPending}
      onClick={() => {
        close?.();
        mutate(action);
      }}
    >
      {task.category === 'done' && <Icon name="check" />}
      {ACTIONS[action]}
    </button>
  );
  const formButton = (name: OwnerForm, close?: () => void): JSX.Element => (
    <button
      key={name}
      type="button"
      className="button"
      onClick={() => {
        close?.();
        // The entry of the menu is gone when the dialog closes, so the focus returns to its button.
        if (close !== undefined) {
          moreRef.current?.focus();
        }
        setForm(name);
      }}
    >
      {FORMS[name].label}
    </button>
  );
  const later = {
    actions: task.actions.filter((action) => !isNext(action)),
    forms: task.forms.filter((name) => !isNext(name)),
  };
  return (
    <>
      {task.actions.filter(isNext).map((action) => actionButton(action))}
      {task.forms.filter(isNext).map((name) => formButton(name))}
      {withMenu && (
        <Link href={`/tasks/${task.id}`} className="button quiet wide-only">
          Open task
        </Link>
      )}
      {withMenu && (
        <MoreActions
          buttonRef={moreRef}
          className={later.actions.length + later.forms.length === 0 ? 'phone-only' : ''}
        >
          {(close) => (
            <>
              <Link href={`/tasks/${task.id}`} className="button phone-only">
                Open task
              </Link>
              {later.actions.map((action) => actionButton(action, close))}
              {later.forms.map((name) => formButton(name, close))}
            </>
          )}
        </MoreActions>
      )}
      {task.forms.map((name) => (
        <FormDialog
          key={name}
          task={task.id}
          form={name}
          isOpen={form === name}
          onChange={(isOpen) => {
            setForm(isOpen ? name : undefined);
          }}
          onDone={onDone}
        />
      ))}
      {error !== null && (
        <span className="danger" role="alert">
          {error.message}
        </span>
      )}
    </>
  );
}

function FormDialog({
  task,
  form,
  isOpen,
  onChange,
  onDone,
}: {
  task: string;
  form: OwnerForm;
  isOpen: boolean;
  onChange: (isOpen: boolean) => void;
  onDone: (() => void) | undefined;
}): JSX.Element {
  const { path, label, field, name, isRequired } = FORMS[form];
  return (
    <Dialog title={`${label}: ${task}`} isOpen={isOpen} onChange={onChange}>
      {(close) => (
        <SendForm
          path={`/api/tasks/${task}/${path}`}
          label={label}
          tone={form === 'cancel' ? 'danger' : 'main'}
          cancelLabel="Back"
          onCancel={close}
          onDone={() => {
            close();
            onDone?.();
          }}
        >
          <Field label={field} name={name}>
            <textarea name={name} rows={4} required={isRequired} />
          </Field>
        </SendForm>
      )}
    </Dialog>
  );
}

type Node = ReturnType<typeof fromMarkdown>['children'][number];

/** The places that links of the whole text can name, such as `[build]: https://example.org`. */
function findDefinitions(nodes: Node[]): Node[] {
  return nodes.flatMap((node) =>
    node.type === 'definition' ? [node] : 'children' in node ? findDefinitions(node.children) : [],
  );
}

/**
 * The first paragraph of a question is its headline. Without one, for example when the question
 * starts with a code block, the headline is empty.
 */
export function splitQuestion(question: string): {
  headline: string;
  rest: string;
  definitions: string;
} {
  const text = withoutBlock(question);
  const { children } = fromMarkdown(text);
  const textOf = ({ position }: Node): string =>
    text.slice(position?.start.offset, position?.end.offset);
  const definitions = findDefinitions(children).map(textOf).join('\n\n');
  const shown = children.filter(({ type }) => type !== 'definition');
  const [first] = shown;
  if (first === undefined || (first.type !== 'paragraph' && first.type !== 'heading')) {
    return { headline: '', rest: question, definitions };
  }
  const rest = [
    text.slice(0, first.position?.start.offset),
    text.slice(first.position?.end.offset),
  ].join('');
  return { headline: textOf(first), rest: shown.length === 1 ? '' : rest, definitions };
}

/** Who asks and when, and whether the owner got a notification. */
export function QuestionFacts({
  question: { by, at, notification },
}: {
  question: Question;
}): JSX.Element {
  return (
    <div className="facts">
      <span className="fact">
        <ActorLabel actor={by} /> asks
      </span>
      <span className="muted">
        <Time at={at} />
      </span>
      {NOTIFICATION_NAMES[notification] !== '' && (
        <span className={notification === 'failed' ? 'danger' : 'muted'}>
          {NOTIFICATION_NAMES[notification]}
        </span>
      )}
    </div>
  );
}

/** What the last review found, when Docket itself asks after too many failed ones. */
export function Findings({ findings }: { findings: string[] }): JSX.Element | null {
  return findings.length === 0 ? null : (
    <ul className="findings" aria-label="Findings">
      {[...new Set(findings)].map((finding) => (
        <li key={finding}>{finding}</li>
      ))}
    </ul>
  );
}

/** The owner can change a suggested answer before they send it. */
export function AnswerDialog({
  task,
  question,
  answer,
  onClose,
  onDone,
}: {
  task: string;
  question: Question;
  /** What the field has at first. Without it, the dialog is closed. */
  answer: string | undefined;
  onClose: () => void;
  onDone: () => void;
}): JSX.Element {
  return (
    <Dialog
      title={`Answer: ${task}`}
      isOpen={answer !== undefined}
      onChange={(isOpen) => {
        if (!isOpen) {
          onClose();
        }
      }}
    >
      {(close) => (
        <SendForm
          path={`/api/tasks/${task}/answer`}
          label="Answer"
          cancelLabel="Back"
          onCancel={close}
          onDone={() => {
            close();
            onDone();
          }}
        >
          <input type="hidden" name="question" value={question.number} />
          <Markdown text={question.text} />
          <Field label="Answer" name="text">
            <textarea name="text" rows={4} required defaultValue={answer} />
          </Field>
        </SendForm>
      )}
    </Dialog>
  );
}

/** A question with its suggested answers. One of them fills the field, which the owner can edit. */
export function Ask({
  task,
  question,
  onDone,
}: {
  task: Task;
  question: Question;
  onDone?: () => void;
}): JSX.Element {
  const fieldRef = useRef<HTMLTextAreaElement>(null);
  const { number, text, options } = question;
  return (
    <>
      <QuestionFacts question={question} />
      <Markdown text={text} />
      <Findings findings={question.findings} />
      <SendForm
        path={`/api/tasks/${task.id}/answer`}
        label="Answer"
        {...(onDone === undefined ? {} : { onDone })}
      >
        <input type="hidden" name="question" value={number} />
        {options.length > 0 && (
          <div className="buttons">
            {[...new Set(options)].map((option) => (
              <button
                key={option}
                type="button"
                className="button option"
                onClick={() => {
                  if (fieldRef.current !== null) {
                    fieldRef.current.value = option;
                    fieldRef.current.focus();
                  }
                }}
              >
                {option}
              </button>
            ))}
          </div>
        )}
        <Field label="Answer" name="text">
          <textarea ref={fieldRef} name="text" rows={3} required />
        </Field>
      </SendForm>
    </>
  );
}

/** What was handed over: who did it, who approved it, and how the owner can check it. */
export function Proof({
  task,
  children,
}: {
  task: Task;
  /** What comes after the summary. */
  children?: ReactNode;
}): JSX.Element | null {
  const { handover } = task;
  if (handover === null) {
    return null;
  }
  const { by, revision, review, summary, how_to_check } = handover;
  return (
    <>
      <div className="facts">
        <span className="fact">
          <ActorLabel actor={by} /> finished
        </span>
        <span className="fact">
          <span className="success">Approved</span> by{' '}
          {review.reviewer !== actorName(review.by) && `${review.reviewer} `}
          <ActorLabel actor={review.by} />
        </span>
        {revision !== null && <code>{revision}</code>}
      </div>
      <div className="lead">
        <Markdown text={summary} />
      </div>
      {children}
      <section>
        <h3>How to check</h3>
        <Markdown text={how_to_check} />
      </section>
    </>
  );
}

/**
 * The links of a task or of an item of the Dump.
 * A link of an item can have the title of its page. Its name is the label, else the title, else
 * the address. With a name, the host of an item link shows where it leads.
 */
export function Links({ links }: { links: (TaskLink | IdeaLink)[] }): JSX.Element {
  return (
    <section>
      <h2>Links</h2>
      <ul className="links">
        {links.map((link) => {
          const { url, label } = link;
          const isOfItem = 'title' in link;
          const name = label === '' && isOfItem ? (link.title ?? '') : label;
          return (
            <li key={`${url} ${label}`}>
              <OutsideLink href={url}>{name === '' ? url : <bdi>{name}</bdi>}</OutsideLink>
              {isOfItem && name !== '' && <span className="muted"> {new URL(url).host}</span>}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

export function LinkedTasks({
  title,
  tasks,
}: {
  title: string;
  tasks: LinkedTask[];
}): JSX.Element | null {
  return tasks.length === 0 ? null : (
    <section>
      <h2>{title}</h2>
      <ul className="links">
        {tasks.map((task) => (
          <li key={task.id}>
            <Link href={`/tasks/${task.id}`}>
              {task.id} {task.title}
            </Link>{' '}
            <span className="muted">{task.status.name}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}

function AddedBy({ by, at }: Added): JSX.Element {
  return (
    <span className="entry">
      <ActorLabel actor={by} />
      <span className="muted">
        <Time at={at} />
      </span>
    </span>
  );
}

/** How the owner deletes one entry of a list. */
type Removal = Pick<Parameters<typeof DeletePart>[0], 'path' | 'label' | 'name'>;

/**
 * A list of what agents added. An empty one is not on the page. After a deletion, the focus goes to
 * the entry that took its place, else to the one before, else to the title of the page.
 */
export function AddedList<Item extends Added>({
  title,
  items,
  itemKey,
  removal,
  children,
}: {
  title: string;
  items: Item[];
  itemKey: (item: Item) => string | number;
  removal?: (item: Item, index: number) => Removal;
  children: (item: Item) => ReactNode;
}): JSX.Element | null {
  const listRef = useRef<HTMLUListElement>(null);
  const [deleted, setDeleted] = useState<{ key: string | number; index: number }>();
  const handledRef = useRef(deleted);
  useEffect(() => {
    // The page can show the deleted entry for a moment longer.
    if (deleted === handledRef.current || items.some((item) => itemKey(item) === deleted?.key)) {
      return;
    }
    handledRef.current = deleted;
    const buttons = [
      ...(listRef.current?.querySelectorAll<HTMLElement>(':scope > li > .line > button') ?? []),
    ];
    const next = buttons[deleted?.index ?? 0] ?? buttons.at(-1);
    (next ?? document.querySelector('main h1'))?.focus();
  });
  return items.length === 0 ? null : (
    <section>
      <h2>{title}</h2>
      <ul className="added" ref={listRef}>
        {items.map((item, index) => (
          <li key={itemKey(item)}>
            {children(item)}
            {removal === undefined ? (
              <AddedBy by={item.by} at={item.at} />
            ) : (
              <span className="line">
                <AddedBy by={item.by} at={item.at} />
                <DeletePart
                  {...removal(item, index)}
                  onDone={() => {
                    setDeleted({ key: itemKey(item), index });
                  }}
                />
              </span>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}

/** The items of the Dump on the other side of a relation. */
export function RelatedIdeas({ ideas }: { ideas: RelatedIdea[] }): JSX.Element {
  return (
    <AddedList title="Ideas" items={ideas} itemKey={({ number }) => number}>
      {({ number, title, state }) => (
        <span className="related">
          <Link href={`/dump/${number}`}>
            Idea {number} {title}
          </Link>
          <span className="muted">{IDEA_STATE_NAMES[state]}</span>
        </span>
      )}
    </AddedList>
  );
}
