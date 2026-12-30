import { fromMarkdown } from 'mdast-util-from-markdown';
import { useMutation } from '@tanstack/react-query';
import {
  use,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type JSX,
  type ReactNode,
} from 'react';
import ReactMarkdown, { type Components } from 'react-markdown';
import type {
  Added,
  Actor,
  Priority,
  PullRequest,
  Reasoned,
  Task,
  TaskLink,
  TaskRow,
} from '../shared/schemas.ts';
import { ApiError, isFailure, send } from './api.ts';
import { useDraft } from './draft.ts';
import { FieldArea, Form, useForm } from './form.tsx';
import { SingleKeysContext, useKeyName, useSingleKey } from './keys.ts';
import {
  actorName,
  formatDay,
  formatMinutes,
  formatTime,
  PRIORITY_NAMES,
  PULL_CHECKS,
  PULL_STATES,
  PULL_WARNINGS,
} from './format.ts';

const WORDMARK = new URL('./wordmark.svg', import.meta.url).href;

/** The logo as the whole name, in the color of the text around it. */
export const Brand = (): JSX.Element => (
  <svg className="brand" role="img" aria-label="Docket">
    <use href={`${WORDMARK}#docket`} />
  </svg>
);

// Actors: round for the owner, a square with the logo for an agent, a gear for Docket.

/** The product of an agent, by the name that the owner gave its key. The styles have the logos. */
const PRODUCTS = [
  { words: /claude/i, product: 'claude' },
  { words: /codex/i, product: 'codex' },
  { words: /antigravity|(?:^|[^a-z])agy(?![a-z])/i, product: 'antigravity' },
];

export function ActorIcon({ actor }: { actor: Actor }): JSX.Element {
  const name = actorName(actor);
  const product = PRODUCTS.find(({ words }) => words.test(name))?.product;
  switch (actor.kind) {
    case 'owner':
      return <span className="icon owner" role="img" aria-label={name} />;
    case 'agent':
      return (
        <span className="icon agent" role="img" aria-label={`Agent ${name}`} data-product={product}>
          {product === undefined && name.slice(0, 2).toUpperCase()}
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
      <span className="cut">{actorName(actor)}</span>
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

/** A browser shows the title of a link only under a mouse. */
const titleText = (title: string | undefined): string =>
  title === undefined || title === '' ? '' : ` (${title})`;

const MARKDOWN: Components = {
  a: ({ href, title, children }) => (
    <>
      <OutsideLink href={href}>{children}</OutsideLink>
      {titleText(title)}
    </>
  ),
  img: ({ src, alt, title }) => (
    <>
      <OutsideLink href={typeof src === 'string' ? src : undefined}>
        {alt === undefined || alt === '' ? 'Image' : alt}
      </OutsideLink>
      {titleText(title)}
    </>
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

export const withoutBlock = (text: string): string =>
  text.replace(BLOCK, '\\').replace(/^(\d+)([.)])/, '$1\\$2');

export type MarkdownNode = ReturnType<typeof fromMarkdown>['children'][number];

const allNodes = (nodes: MarkdownNode[]): MarkdownNode[] =>
  nodes.flatMap((node) => [node, ...('children' in node ? allNodes(node.children) : [])]);

/** The places that links of a text can name, such as `[build]: https://example.org`. */
export const findDefinitions = (nodes: MarkdownNode[]): (MarkdownNode & { type: 'definition' })[] =>
  allNodes(nodes).filter((node) => node.type === 'definition');

/** A web address, or a page of Docket. */
const ADDRESS =
  /^(?:https?:|mailto:|\/(?:tasks|waiting|board|plan|roadmap|calendar|views|search|dump|projects|time|keys)(?:[/?#]|$))/i;

/**
 * Markdown reads a text such as `[Question]: Proceed?` as the address of a link, and shows nothing.
 * When it is not where a link of the text leads, this makes plain words of it.
 */
export function withoutHidden(text: string): string {
  const { children } = fromMarkdown(text);
  const used = new Set(
    allNodes(children).flatMap((node) =>
      node.type === 'linkReference' || node.type === 'imageReference' ? [node.identifier] : [],
    ),
  );
  // Of two addresses with the same name, Markdown uses the first.
  const starts = findDefinitions(children)
    .filter(({ identifier, url }) => !(used.delete(identifier) && ADDRESS.test(url)))
    .map(({ position }) => position?.start.offset ?? 0);
  return starts.reduceRight((all, at) => `${all.slice(0, at)}\\${all.slice(at)}`, text);
}

const PLAIN: Components = {
  a: ({ title, children }) => (
    <>
      {children}
      {titleText(title)}
    </>
  ),
  img: ({ alt, title }) => (
    <>
      {alt === undefined || alt === '' ? 'Image' : alt}
      {titleText(title)}
    </>
  ),
};

/** Markdown inside a heading: words only, with no blocks. */
export function Inline({
  text,
  definitions = '',
  isPlain = false,
}: {
  text: string;
  /** Where the reference links of the text lead. */
  definitions?: string;
  /** Inside a link, the text has no links of its own. */
  isPlain?: boolean;
}): JSX.Element {
  return (
    <ReactMarkdown
      components={{ ...(isPlain ? PLAIN : MARKDOWN), p: ({ children }) => <>{children}</> }}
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
      <ReactMarkdown components={PLAIN} allowedElements={['a', 'img']} unwrapDisallowed>
        {withoutHidden(withoutBlock(text))}
      </ReactMarkdown>
    </span>
  );
}

// Loading and errors

/** The shape of a list that is not there yet. It comes late, so that a fast page does not blink. */
function Skeleton(): JSX.Element {
  return (
    <div className="skeleton" aria-hidden="true">
      {[1, 2, 3, 4, 5, 6].map((entry) => (
        <div key={entry}>
          <span />
          <span />
        </div>
      ))}
    </div>
  );
}

export function Pending({ error }: { error: Error | null }): JSX.Element {
  return error === null ? (
    <div className="pending" role="status">
      <span className="hidden-text">Loading</span>
      <Skeleton />
    </div>
  ) : (
    <p className="pending danger" role="alert">
      {error.message}
    </p>
  );
}

/** Why newer data did not come, beside the data of before. The frame says a lost Docket. */
export function LaterError({ error }: { error?: Error | null | undefined }): JSX.Element | null {
  return error instanceof ApiError && error.status !== 0 ? <Pending error={error} /> : null;
}

// Forms

/** The projects of a choice. Two can have the same name, so these have their key too. */
export function ProjectOptions({
  projects,
}: {
  projects: { key: string; name: string }[];
}): JSX.Element {
  return (
    <>
      {projects.map(({ key, name }) => (
        <option key={key} value={key}>
          {projects.some((other) => other.name === name && other.key !== key)
            ? `${name} (${key})`
            : name}
        </option>
      ))}
    </>
  );
}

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
    <FieldArea label={label} name={name}>
      {children ?? (
        <input
          name={name}
          autoComplete="off"
          required
          {...DATE_LIMITS[input.type ?? '']}
          {...input}
        />
      )}
    </FieldArea>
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

/** The buttons of a dialog stay in view while its form scrolls, so an error can be out of it. */
export function showProblem(problem: HTMLElement | null): void {
  problem?.scrollIntoView({ block: 'nearest' });
}

/** What went wrong with a form, when it is not at a field. */
export function FormProblem({
  error,
  children,
}: {
  error: Error | null;
  /** More about the error. */
  children?: ReactNode;
}): ReactNode {
  const { isAtFields } = useForm();
  return (
    error !== null &&
    !isAtFields(error) && (
      <>
        <p ref={showProblem} className="form-problem danger" role="alert">
          {error.message}
        </p>
        {children}
      </>
    )
  );
}

/** What a form says on its button. After a failure of the server, the same text goes again. */
export const sendLabel = (label: string, error: Error | null): string =>
  isFailure(error) ? 'Try again' : label;

/** What went wrong and is not at a field, and the buttons of a form. */
export function FormEnd({
  label,
  error,
  isPending,
  onCancel,
  cancelLabel = 'Cancel',
  tone = 'main',
  extra,
  children,
}: {
  label: string;
  error: Error | null;
  isPending: boolean;
  onCancel?: (() => void) | undefined;
  cancelLabel?: string | undefined;
  tone?: 'main' | 'danger' | 'plain' | undefined;
  /** Another action, away from the others. */
  extra?: ReactNode;
  /** More about the error. */
  children?: ReactNode;
}): JSX.Element {
  return (
    <>
      <FormProblem error={error}>{children}</FormProblem>
      <div className="buttons">
        <button type="submit" className={`button ${tone}`} disabled={isPending}>
          {sendLabel(label, error)}
        </button>
        {onCancel !== undefined && (
          <button type="button" className="button" onClick={onCancel}>
            {cancelLabel}
          </button>
        )}
        {extra}
      </div>
    </>
  );
}

/** What a form sends, and what it does with its draft after a good answer. */
interface Sending {
  body: unknown;
  onSent: () => void;
}

/** Sends the fields as they are. The server checks them and says what is wrong. */
export function SendForm({
  method = 'POST',
  path,
  label,
  draft,
  onDone,
  onCancel,
  cancelLabel,
  tone,
  extra,
  children,
}: {
  method?: 'POST' | 'PATCH' | 'DELETE';
  path: string;
  label: string;
  /** Keeps what the owner wrote under this name, until they send it or select "Cancel". */
  draft?: string | undefined;
  onDone?: (answer: unknown) => void;
  onCancel?: () => void;
  cancelLabel?: string;
  tone?: 'main' | 'danger' | 'plain';
  extra?: ReactNode;
  children?: ReactNode;
}): JSX.Element {
  const formRef = useRef<HTMLFormElement>(null);
  const { keep, forget, sending } = useDraft(formRef, draft);
  const { mutate, isPending, error } = useMutation({
    mutationFn: async ({ body }: Sending) => send(method, path, body),
    onSuccess: (answer, { onSent }) => {
      onSent();
      onDone?.(answer);
    },
  });
  return (
    <Form
      ref={formRef}
      error={error}
      isPending={isPending}
      onChange={keep}
      onSend={(form) => {
        mutate({ body: Object.fromEntries(new FormData(form)), onSent: sending() });
      }}
    >
      {children}
      <FormEnd
        label={label}
        error={error}
        isPending={isPending}
        onCancel={
          onCancel === undefined
            ? undefined
            : () => {
                // "Back" is another word, which leaves the text.
                if (cancelLabel === undefined) {
                  forget();
                }
                onCancel();
              }
        }
        cancelLabel={cancelLabel}
        tone={tone}
        extra={extra}
      />
    </Form>
  );
}

/** Runs an action only while its part of the page is there. A late answer must not do it. */
export function useWhileShown(action: () => void): () => void {
  const isShownRef = useRef(false);
  useLayoutEffect(() => {
    isShownRef.current = true;
    return () => {
      isShownRef.current = false;
    };
  }, []);
  return () => {
    if (isShownRef.current) {
      action();
    }
  };
}

/** One opening of a dialog. It cannot close the next one. */
function Opening({
  close,
  children,
}: {
  close: () => void;
  children: (close: () => void) => ReactNode;
}): ReactNode {
  return children(useWhileShown(close));
}

/** A dialog that is open while the page says so. The browser keeps the focus inside. */
export function Dialog({
  title,
  isTitleHidden = false,
  className,
  isLight = false,
  isOpen,
  onChange,
  children,
}: {
  title: string;
  /** When the content says the same. */
  isTitleHidden?: boolean;
  className?: string | undefined;
  /** Whether a click beside it closes it, when the page is still visible there. */
  isLight?: boolean;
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
      // The browser takes the first control, which can be a choice above the form.
      dialog.querySelector<HTMLElement>('[data-first]')?.focus();
    } else if (!isOpen) {
      dialog?.close();
    }
  }, [isOpen]);
  return (
    <dialog
      ref={dialogRef}
      className={className}
      aria-label={title}
      closedby={isLight ? 'any' : 'closerequest'}
      onCancel={({ target, currentTarget }) => {
        // The page must know of Escape at once, or a shortcut right after it does nothing.
        // A field for a file sends this event too.
        if (target === currentTarget) {
          onChange(false);
        }
      }}
      onClose={({ currentTarget }) => {
        // The event comes late, so the dialog can be open again.
        onChange(currentTarget.open);
      }}
    >
      {isOpen && (
        <>
          <h2 className={isTitleHidden ? 'hidden-text' : undefined}>{title}</h2>
          <Opening
            close={() => {
              onChange(false);
            }}
          >
            {children}
          </Opening>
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

/** The cap of a single key, while the owner has these keys on. */
export function KeyCap({ name }: { name: string }): JSX.Element | null {
  return use(SingleKeysContext) ? <kbd aria-hidden="true">{name.toUpperCase()}</kbd> : null;
}

/** A button that opens a dialog. The focus returns to it later. */
export function DialogButton({
  label,
  name,
  title,
  className = 'button',
  isCurrent = false,
  shortcut,
  panel,
  isCompose = false,
  children,
}: {
  label: ReactNode;
  /** What the button is called, when its label does not say it. */
  name?: string;
  title: string;
  className?: string;
  /** Whether the page shows now what the dialog leads to. */
  isCurrent?: boolean;
  /** The single key that opens the dialog too. */
  shortcut?: string | undefined;
  /** The class of a dialog that leaves the page visible beside it. */
  panel?: string;
  /** Whether it has the look of the form for a new task. */
  isCompose?: boolean;
  children: (close: () => void) => ReactNode;
}): JSX.Element {
  const [isOpen, setIsOpen] = useState(false);
  const open = useCallback(() => {
    setIsOpen(true);
  }, []);
  useSingleKey(shortcut ?? '', shortcut === undefined ? undefined : open);
  const keyName = useKeyName(shortcut);
  return (
    <>
      <button
        type="button"
        className={className}
        aria-label={name}
        aria-current={isCurrent ? 'true' : undefined}
        aria-keyshortcuts={keyName}
        onClick={open}
      >
        {label}
        {shortcut !== undefined && <KeyCap name={shortcut} />}
      </button>
      <Dialog
        title={title}
        className={panel ?? (isCompose ? 'compose' : undefined)}
        isLight={panel !== undefined}
        isOpen={isOpen}
        onChange={setIsOpen}
      >
        {children}
      </Dialog>
    </>
  );
}

// Tasks

/** Each priority has a color. Its word says the same. */
export function PriorityMark({ priority }: { priority: Priority }): JSX.Element {
  return <span className={`priority ${priority}`}>{PRIORITY_NAMES[priority]}</span>;
}

/** The due date of a task, or how late it is. */
export function DueMark({
  task: { due, late },
  isNamed = false,
}: {
  task: Pick<TaskRow, 'due' | 'late'>;
  /** Whether the word is there already, such as in the head of a table. */
  isNamed?: boolean;
}): JSX.Element | null {
  if (late !== null) {
    return <span className="danger">{late === 1 ? '1 day late' : `${late} days late`}</span>;
  }
  return due === null ? null : (
    <span>
      {!isNamed && 'Due '}
      {formatDay(due)}
    </span>
  );
}

/** For how long an agent with a stale claim is silent. */
export function StaleMark({
  silent,
  isShort = false,
}: {
  silent: number;
  isShort?: boolean;
}): JSX.Element {
  return (
    <span className="danger">
      Stale, {!isShort && 'silent for '}
      {formatMinutes(silent)}
    </span>
  );
}

/** What is special about a task. A normal task has none of these. */
export function TaskMarks({
  task,
}: {
  task: Pick<TaskRow, 'priority' | 'due' | 'late' | 'stale' | 'silent' | 'blocked' | 'needs_you'>;
}): JSX.Element | null {
  const { priority, due, stale, silent, blocked, needs_you } = task;
  if (priority === 'normal' && due === null && !stale && !blocked && !needs_you) {
    return null;
  }
  return (
    <span className="marks muted">
      {needs_you && <span className="attention">Needs you</span>}
      {stale && silent !== null && <StaleMark silent={silent} />}
      {blocked && <span className="strong">Blocked</span>}
      {priority !== 'normal' && <PriorityMark priority={priority} />}
      <DueMark task={task} />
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
      {pulls.map(({ url, name, title, state, checks, head, size, warnings }) => (
        <li key={url}>
          <OutsideLink href={url}>{name}</OutsideLink> {title}
          <span className="facts muted">
            <span>{PULL_STATES[state]}</span>
            <span>{PULL_CHECKS[checks]}</span>
            <code>{head.slice(0, 7)}</code>
            {size !== null && (
              <>
                <span>{size.files === 1 ? '1 file' : `${size.files} files`}</span>
                <span>
                  +{size.added} −{size.removed}
                </span>
              </>
            )}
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

/** What the agent did not test, if they said it. */
export function NotTested({ text }: { text: string | null }): JSX.Element | null {
  return text === null ? null : (
    <section>
      <h3>Not tested</h3>
      <Markdown text={text} />
    </section>
  );
}

/** What was handed over: who did it, who approved it, and how the owner can check it. */
export function Proof({ task }: { task: Task }): JSX.Element | null {
  const { handover } = task;
  if (handover === null) {
    return null;
  }
  const { by, review, summary, how_to_check, not_tested } = handover;
  return (
    <>
      <p className="proved">
        <ActorLabel actor={by} /> finished,{' '}
        {review.reviewer !== actorName(review.by) && `${review.reviewer} `}
        <ActorLabel actor={review.by} /> approved
      </p>
      <div className="lead">
        <Markdown text={summary} />
      </div>
      <section>
        <h3>How to check</h3>
        <Markdown text={how_to_check} />
      </section>
      <NotTested text={not_tested} />
    </>
  );
}

/**
 * The links of a task or of an item of the Dump.
 * A link of an item can have the title of its page. Its name is the label, else the title, else
 * the address. With a name, the host of an item link shows where it leads.
 */
export function Links({ links }: { links: TaskLink[] }): JSX.Element {
  return (
    <section>
      <h2>Links</h2>
      <ul className="links">
        {links.map(({ url, label }) => (
          <li key={`${url} ${label}`}>
            <OutsideLink href={url}>{label === '' ? url : <bdi>{label}</bdi>}</OutsideLink>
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
  end,
  children,
}: {
  title: string;
  items: Item[];
  itemKey: (item: Item) => string | number;
  removal?: (item: Item, index: number) => Removal;
  /** What comes after the list, also after an empty one. */
  end?: ReactNode;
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
  return items.length === 0 && end === undefined ? null : (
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
      {end}
    </section>
  );
}
