// What the owner reads and decides about one task, in the Inbox and on the page of the task.
import { useMutation } from '@tanstack/react-query';
import { fromMarkdown } from 'mdast-util-from-markdown';
import { useEffect, useRef, useState, type JSX, type ReactNode, type Ref } from 'react';
import { Link } from 'wouter';
import type { Actor, OwnerAction, OwnerForm, Question, Task } from '../shared/schemas.ts';
import { send } from './api.ts';
import { formatDay, NOTIFICATION_NAMES } from './format.ts';
import { Icon } from './icons.tsx';
import {
  ActorLabel,
  Dialog,
  DialogButton,
  Field,
  findDefinitions,
  Inline,
  Markdown,
  type MarkdownNode,
  Reason,
  SendForm,
  TextChange,
  Time,
  withoutBlock,
  withoutHidden,
} from './parts.tsx';

/** In more than one line, these start a real heading, or a list or a quote that goes on. */
const REAL_BLOCK = /^(?:#{2,6}\s.*\n|([>*+-]).*\n\s*\1|\d+[.)].*\n\s*\d+[.)])/;

/** The question with each mark that Markdown would hide. */
const toShown = (question: string): string =>
  withoutHidden(REAL_BLOCK.test(question) ? question : withoutBlock(question));

/**
 * The first paragraph of a question is its headline. Without one, for example when the question
 * starts with a code block, the headline is empty.
 */
function splitQuestion(question: string): {
  headline: string;
  rest: string;
  definitions: string;
} {
  const text = toShown(question);
  const { children } = fromMarkdown(text);
  const textOf = ({ position }: MarkdownNode): string =>
    text.slice(position?.start.offset, position?.end.offset);
  const definitions = findDefinitions(children).map(textOf).join('\n\n');
  const shown = children.filter(({ type }) => type !== 'definition');
  const [first] = shown;
  if (first?.type !== 'paragraph' && first?.type !== 'heading') {
    return { headline: '', rest: text, definitions };
  }
  const rest = [
    text.slice(0, first.position?.start.offset),
    text.slice(first.position?.end.offset),
  ].join('');
  return { headline: textOf(first), rest: shown.length === 1 ? '' : rest, definitions };
}

/** A long question is still the headline, but it must stay easy to read. */
function headlineSize({ length }: string): string {
  return length > 300 ? 'long' : length > 120 ? '' : 'asked';
}

/** The question or the title, with what the owner must know first. */
export function TaskHead({
  task,
  level: Heading,
  headingRef,
  children,
}: {
  task: Task;
  level: 'h1' | 'h2';
  headingRef?: Ref<HTMLHeadingElement>;
  /** What comes after the title. */
  children?: ReactNode;
}): JSX.Element {
  const { project, question, priority, due, blocked, stale } = task;
  const { headline, definitions } = splitQuestion(question?.text ?? '');
  const isAsked = question !== null && headline !== '';
  return (
    <div>
      <div className="meta">
        <span className="dot" data-color={project.color} />
        <Link href={`/projects/${project.key}`}>{project.name}</Link>
        <span>{task.id}</span>
        {isAsked && <span>{task.title}</span>}
        {due !== null && <span>Due {formatDay(due)}</span>}
        {blocked && <span className="strong">Blocked</span>}
        {stale && <span className="danger">Stale</span>}
      </div>
      <Heading
        className={`title ${isAsked ? headlineSize(headline) : priority}`}
        ref={headingRef}
        tabIndex={-1}
      >
        {isAsked ? <Inline text={headline} definitions={definitions} /> : task.title}
      </Heading>
      <TextChange task={task} />
      {children}
    </div>
  );
}

/** Who asks and when, and whether the owner got a notification. */
function QuestionFacts({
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
function Findings({ findings }: { findings: string[] }): JSX.Element | null {
  return findings.length === 0 ? null : (
    <ul className="findings" aria-label="Findings">
      {[...new Set(findings)].map((finding) => (
        <li key={finding}>{finding}</li>
      ))}
    </ul>
  );
}

/** Who asks, the rest of the question and its suggested answers. */
export function QuestionPart({
  question,
  onAnswer,
}: {
  question: Question;
  onAnswer: (answer: string) => void;
}): JSX.Element {
  const { rest } = splitQuestion(question.text);
  return (
    <section className="stack" aria-label="Question">
      <QuestionFacts question={question} />
      {rest !== '' && <Markdown text={rest} />}
      <Findings findings={question.findings} />
      {question.options.length > 0 && (
        <div className="answers">
          {[...new Set(question.options)].map((option) => (
            <button
              key={option}
              type="button"
              className="button"
              onClick={() => {
                onAnswer(option);
              }}
            >
              {option}
            </button>
          ))}
        </div>
      )}
    </section>
  );
}

/** The owner can change a suggested answer before they send it. */
function AnswerDialog({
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
          <Markdown text={toShown(question.text)} />
          <Field label="Answer" name="text">
            <textarea name="text" rows={4} required defaultValue={answer} />
          </Field>
        </SendForm>
      )}
    </Dialog>
  );
}

/** Opens the dialog for an answer. The suggested answers open it too, with their text. */
export function WriteAnswer({
  task,
  question,
  answer,
  onChange,
  onDone,
}: {
  task: string;
  question: Question;
  answer: string | undefined;
  onChange: (answer: string | undefined) => void;
  onDone?: () => void;
}): JSX.Element {
  return (
    <>
      <button
        type="button"
        className={question.options.length === 0 ? 'button main' : 'button'}
        onClick={() => {
          onChange('');
        }}
      >
        Write an answer
      </button>
      <AnswerDialog
        key={question.number}
        task={task}
        question={question}
        answer={answer}
        onClose={() => {
          onChange(undefined);
        }}
        onDone={() => onDone?.()}
      />
    </>
  );
}

function CompletedBy({ by, at }: { by: Actor; at: string }): JSX.Element {
  return (
    <span className="fact muted">
      Completed by <ActorLabel actor={by} /> <Time at={at} />
    </span>
  );
}

/** Who ended or reopened a task, and why. */
export function Ending({ task }: { task: Task }): JSX.Element {
  return (
    <>
      {task.cancellation !== null && <Reason label="Cancelled" value={task.cancellation} />}
      {task.reopening !== null && <Reason label="Reopened" value={task.reopening} />}
      {task.completion !== null && <CompletedBy {...task.completion} />}
    </>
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

function TextForm({
  task,
  form,
  close,
  onDone,
}: {
  task: string;
  form: OwnerForm;
  close: () => void;
  onDone: (() => void) | undefined;
}): JSX.Element {
  const { path, label, field, name, isRequired } = FORMS[form];
  return (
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
  );
}

/** An entry of the menu: a link, a click or a dialog. */
export type MenuItem = { label: string; isPhoneOnly?: boolean; isLast?: boolean } & (
  | { href: string }
  | { onSelect: () => void }
  | { title: string; dialog: (close: () => void) => ReactNode }
);

/** What the owner needs less often. Escape or a click elsewhere closes it. */
export function MoreActions({
  items,
  name = 'More actions',
}: {
  items: MenuItem[];
  /** What the button is called, when the page has several. */
  name?: string;
}): JSX.Element {
  const areaRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const [isOpen, setIsOpen] = useState(false);
  const [asked, setAsked] = useState<string>();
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
  }, [isOpen]);
  return (
    <div
      className={`more-actions ${items.every(({ isPhoneOnly }) => isPhoneOnly === true) ? 'phone-only' : ''}`}
      ref={areaRef}
    >
      <button
        ref={buttonRef}
        type="button"
        className="button quiet"
        aria-label={name}
        aria-expanded={isOpen}
        onClick={() => {
          setIsOpen(!isOpen);
        }}
      >
        <Icon name="more" />
      </button>
      {isOpen && (
        <div className="popup">
          {items.map((item) =>
            'href' in item ? (
              <Link
                key={item.label}
                href={item.href}
                className={item.isPhoneOnly === true ? 'button phone-only' : 'button'}
              >
                {item.label}
              </Link>
            ) : (
              <button
                key={item.label}
                type="button"
                className="button"
                onClick={() => {
                  setIsOpen(false);
                  // The entry is gone when its dialog closes, so the focus returns to the menu.
                  buttonRef.current?.focus();
                  if ('dialog' in item) {
                    setAsked(item.label);
                  } else {
                    item.onSelect();
                  }
                }}
              >
                {item.label}
              </button>
            ),
          )}
        </div>
      )}
      {items.map(
        (item) =>
          'dialog' in item && (
            <Dialog
              key={item.label}
              title={item.title}
              isOpen={asked === item.label}
              onChange={(isAsked) => {
                setAsked(isAsked ? item.label : undefined);
              }}
            >
              {item.dialog}
            </Dialog>
          ),
      )}
    </div>
  );
}

/** The next steps are buttons: to release, to accept, to send back or to reopen. */
function isNext(task: Task, name: OwnerAction | OwnerForm): boolean {
  return name === 'release' || name === 'reopen' || (task.category === 'done' && name !== 'cancel');
}

/** What the owner can do with a task. The menu has the rest. */
export function TaskActions({
  task,
  onDone,
  items,
  children,
}: {
  task: Task;
  onDone?: () => void;
  /** More for the menu. */
  items: MenuItem[];
  /** What comes between the next steps and the menu. */
  children: ReactNode;
}): JSX.Element {
  const { mutate, isPending, error } = useMutation({
    mutationFn: async (action: OwnerAction) => send('POST', `/api/tasks/${task.id}/${action}`),
    onSuccess: () => onDone?.(),
  });
  const later: MenuItem[] = [
    ...task.actions
      .filter((action) => !isNext(task, action))
      .map((action) => ({
        label: ACTIONS[action],
        onSelect: () => {
          mutate(action);
        },
      })),
    ...task.forms
      .filter((form) => !isNext(task, form))
      .map((form) => ({
        label: FORMS[form].label,
        title: `${FORMS[form].label}: ${task.id}`,
        dialog: (close: () => void) => (
          <TextForm task={task.id} form={form} close={close} onDone={onDone} />
        ),
      })),
  ];
  return (
    <>
      {task.actions
        .filter((action) => isNext(task, action))
        .map((action) => (
          <button
            key={action}
            type="button"
            className="button main"
            disabled={isPending}
            onClick={() => {
              mutate(action);
            }}
          >
            {action === 'complete' && <Icon name="check" />}
            {ACTIONS[action]}
          </button>
        ))}
      {task.forms
        .filter((form) => isNext(task, form))
        .map((form) => (
          <DialogButton
            key={form}
            label={FORMS[form].label}
            title={`${FORMS[form].label}: ${task.id}`}
          >
            {(close) => <TextForm task={task.id} form={form} close={close} onDone={onDone} />}
          </DialogButton>
        ))}
      {children}
      <MoreActions
        items={[
          ...items.filter(({ isLast }) => isLast !== true),
          ...later,
          ...items.filter(({ isLast }) => isLast === true),
        ]}
      />
      {error !== null && (
        <span className="danger" role="alert">
          {error.message}
        </span>
      )}
    </>
  );
}
