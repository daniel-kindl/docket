// What the owner reads and decides about one task, in the Inbox and on the page of the task.
import { useMutation, useMutationState } from '@tanstack/react-query';
import { fromMarkdown } from 'mdast-util-from-markdown';
import { useRef, useState, type JSX, type ReactNode, type Ref } from 'react';
import { Link } from 'wouter';
import type {
  Actor,
  OwnerAction,
  OwnerForm,
  Question,
  Suggestion,
  Task,
} from '../shared/schemas.ts';
import { send } from './api.ts';
import { draftOf, useDraft } from './draft.ts';
import { useKeyName, useSingleKey } from './keys.ts';
import { useIsPhone } from './media.ts';
import { formatMinutes, formatWork, NOTIFICATION_NAMES } from './format.ts';
import { FieldArea, Form } from './form.tsx';
import {
  ActorLabel,
  Dialog,
  DialogButton,
  Field,
  findDefinitions,
  FormProblem,
  sendLabel,
  Inline,
  KeyCap,
  Markdown,
  Reason,
  SendForm,
  TextChange,
  Time,
  type MarkdownNode,
  withoutBlock,
  withoutHidden,
} from './parts.tsx';
import { keepInPage, usePopup } from './popup.tsx';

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
  return length > 300 ? 'long' : '';
}

/** The question or the title in a list. */
export function Headline({ task }: { task: Task }): JSX.Element {
  const { headline, definitions } = splitQuestion(task.question?.text ?? '');
  return headline === '' ? (
    <>{task.title}</>
  ) : (
    <Inline text={headline} definitions={definitions} isPlain />
  );
}

/** The question or the title, with what the owner must know first. */
export function TaskHead({
  task,
  level: Heading,
  headingRef,
  isPage = false,
}: {
  task: Task;
  level: 'h1' | 'h2';
  headingRef?: Ref<HTMLHeadingElement>;
  /** The page of the task has the state and the work beside the text. */
  isPage?: boolean;
}): JSX.Element {
  const { question, handover, minutes, time, blocked, stale } = task;
  const { headline, definitions } = splitQuestion(question?.text ?? '');
  const isAsked = question !== null && headline !== '';
  return (
    <div className="task-head">
      <Heading
        className={`title ${isAsked ? headlineSize(headline) : ''}`}
        ref={headingRef}
        tabIndex={-1}
      >
        {isAsked ? <Inline text={headline} definitions={definitions} /> : task.title}
      </Heading>
      <div className="meta">
        {question !== null && (
          <span>
            <ActorLabel actor={question.by} />{' '}
            {isPage ? 'asks' : `asked ${formatMinutes(minutes)} ago`}
          </span>
        )}
        {isAsked && <span>{task.title}</span>}
        {!isPage && task.category === 'done' && handover !== null && (
          <>
            <span>
              <ActorLabel actor={handover.by} /> finished
            </span>
            {time.working > 0 && <span>{formatWork(time.working)} of work</span>}
          </>
        )}
        {blocked && <span className="strong">Blocked</span>}
        {stale && <span className="danger">Stale</span>}
        {question !== null && NOTIFICATION_NAMES[question.notification] !== '' && (
          <span className={question.notification === 'failed' ? 'danger' : ''}>
            {NOTIFICATION_NAMES[question.notification]}
          </span>
        )}
      </div>
      <TextChange task={task} />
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

const formOf = (task: string): string => `answer-${task}`;

const answerKey = (task: string, question: number): unknown[] => ['answer', task, question];

/** Sends the answer of the form on the page. The Inbox has it below the entry. */
export function SendAnswer({ task, question }: { task: string; question: number }): JSX.Element {
  const isPhone = useIsPhone();
  const last = useMutationState({
    filters: { mutationKey: answerKey(task, question) },
    select: ({ state }) => state,
  }).at(-1);
  return (
    <button
      type="submit"
      form={formOf(task)}
      className="button main"
      disabled={last?.status === 'pending'}
    >
      {sendLabel('Send answer', last?.error ?? null)}
      {!isPhone && <kbd aria-hidden="true">Enter</kbd>}
    </button>
  );
}

function Option({
  suggestion: { answer, result },
  shortcut,
  isSelected,
  isPending,
  onSelect,
}: {
  suggestion: Suggestion;
  /** The single key that selects it. */
  shortcut: string | undefined;
  isSelected: boolean;
  /** Whether an answer is on the way. Then another choice would come too late. */
  isPending: boolean;
  onSelect: (field: HTMLInputElement) => void;
}): JSX.Element {
  const ref = useRef<HTMLInputElement>(null);
  const keyName = useKeyName(shortcut);
  const select = (): void => {
    ref.current?.focus();
    ref.current?.click();
  };
  useSingleKey(shortcut ?? '', shortcut === undefined ? undefined : select);
  return (
    <label>
      <input
        ref={ref}
        type="radio"
        name="option"
        value={answer}
        checked={isSelected}
        disabled={isPending}
        aria-keyshortcuts={keyName}
        // A second press takes the selection back. The browser sends no change for it.
        onClick={({ currentTarget }) => {
          onSelect(currentTarget);
        }}
        onChange={() => undefined}
      />
      <span>
        {answer}
        {result !== null && <span className="result">{result}</span>}
      </span>
      {shortcut !== undefined && <KeyCap name={shortcut} />}
    </label>
  );
}

/** The rest of the question, its suggested answers, and the field for a note or an own answer. */
export function QuestionPart({
  task,
  question,
  hasKeys = false,
  onDone,
  children,
}: {
  task: string;
  question: Question;
  /** Whether 1 to 5 select an answer. These keys belong to the Inbox. */
  hasKeys?: boolean;
  onDone?: () => void;
  /** The button, when it is not somewhere else on the page. */
  children?: ReactNode;
}): JSX.Element {
  const { rest } = splitQuestion(question.text);
  return (
    <section className="stack" aria-label="Question">
      {rest !== '' && <Markdown text={rest} />}
      <Findings findings={question.findings} />
      <AnswerForm
        key={question.number}
        task={task}
        question={question}
        hasKeys={hasKeys}
        onDone={onDone}
      >
        {children}
      </AnswerForm>
    </section>
  );
}

function AnswerForm({
  task,
  question: { number, options },
  hasKeys,
  onDone,
  children,
}: {
  task: string;
  question: Question;
  hasKeys: boolean;
  onDone: (() => void) | undefined;
  children: ReactNode;
}): JSX.Element {
  const isPhone = useIsPhone();
  const formRef = useRef<HTMLFormElement>(null);
  const wordsRef = useRef<HTMLTextAreaElement>(null);
  const draft = `answer ${task} ${number}`;
  const [option, setOption] = useState(() => draftOf(draft, 'option'));
  const { keep, forget } = useDraft(formRef, draft);
  const { mutate, isPending, error, reset } = useMutation({
    mutationKey: answerKey(task, number),
    // The button of a later visit starts new.
    gcTime: 0,
    mutationFn: async (words: string) =>
      send('POST', `/api/tasks/${task}/answer`, {
        question: number,
        text: option ?? words,
        ...(option !== undefined && words.trim() !== '' && { note: words }),
      }),
    onSuccess: () => {
      forget();
      onDone?.();
    },
  });
  // Two answers can have the same words.
  const suggestions = [...new Map(options.map((one) => [one.answer, one])).values()];
  const label = option === undefined ? 'Your own answer' : 'Add a note';
  return (
    <Form
      ref={formRef}
      id={formOf(task)}
      className="answers"
      onChange={keep}
      error={error}
      isPending={isPending}
      names={{ text: 'words', note: 'words' }}
      onSend={() => {
        mutate(wordsRef.current?.value ?? '');
      }}
    >
      {options.length > 0 && (
        <div role="radiogroup" aria-label="Suggested answers">
          {suggestions.map((suggestion, index) => (
            <Option
              key={suggestion.answer}
              suggestion={suggestion}
              shortcut={hasKeys ? String(index + 1) : undefined}
              isSelected={suggestion.answer === option}
              isPending={isPending}
              onSelect={(field) => {
                field.checked = suggestion.answer !== option;
                setOption(field.checked ? suggestion.answer : undefined);
                // The words mean something else now, and so does what is wrong with them.
                reset();
                keep();
              }}
            />
          ))}
        </div>
      )}
      <FieldArea name="words">
        <textarea
          ref={wordsRef}
          name="words"
          rows={1}
          aria-label={label}
          placeholder={label}
          required={option === undefined}
          onKeyDown={(event) => {
            // The keyboard of a phone has no Shift and Enter for a new line.
            const isSend = event.key === 'Enter' && !event.shiftKey && !isPhone;
            if (isSend && !event.nativeEvent.isComposing) {
              event.preventDefault();
              event.currentTarget.form?.requestSubmit();
            }
          }}
        />
      </FieldArea>
      <FormProblem error={error} />
      {children}
    </Form>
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
      draft={`${path} ${task}`}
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
export type MenuItem = { label: string; isLast?: boolean } & (
  | { href: string }
  | { onSelect: () => void }
  | { title: string; dialog: (close: () => void) => ReactNode }
);

/** What the owner needs less often. Escape or a click elsewhere closes it. */
export function MoreActions({
  items,
  label = 'More',
  name = 'More actions',
}: {
  items: MenuItem[];
  label?: string;
  /** What the button is called. It starts with the label, or the row says what it belongs to. */
  name?: string;
}): JSX.Element | null {
  const { areaRef, buttonRef, isOpen, setIsOpen } = usePopup();
  const [asked, setAsked] = useState<string>();
  if (items.length === 0) {
    return null;
  }
  return (
    <div className="more-actions" ref={areaRef}>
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
        {label}
      </button>
      {isOpen && (
        <div className="popup" ref={keepInPage}>
          {items.map((item) =>
            'href' in item ? (
              <Link key={item.label} href={item.href} className="button">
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

function ActionButton({
  label,
  shortcut,
  isMain,
  isPending,
  onPress,
}: {
  label: string;
  isMain: boolean;
  shortcut: string | undefined;
  isPending: boolean;
  onPress: () => void;
}): JSX.Element {
  useSingleKey(shortcut ?? '', shortcut === undefined || isPending ? undefined : onPress);
  const keyName = useKeyName(shortcut);
  return (
    <button
      type="button"
      className={`button ${isMain ? 'main' : ''}`}
      aria-keyshortcuts={keyName}
      disabled={isPending}
      onClick={onPress}
    >
      {label}
      {shortcut !== undefined && <KeyCap name={shortcut} />}
    </button>
  );
}

/** What the owner can do with a task. The menu has the rest. */
export function TaskActions({
  task,
  onDone,
  items,
  shortcuts,
  children,
}: {
  task: Task;
  onDone?: () => void;
  /** The single keys of the next steps. */
  shortcuts?: Partial<Record<OwnerAction | OwnerForm, string>>;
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
          <ActionButton
            key={action}
            label={ACTIONS[action]}
            shortcut={shortcuts?.[action]}
            // "Copy for T3" is the main action of a task that can start.
            isMain={!task.startable}
            isPending={isPending}
            onPress={() => {
              mutate(action);
            }}
          />
        ))}
      {task.forms
        .filter((form) => isNext(task, form))
        .map((form) => (
          <DialogButton
            key={form}
            label={FORMS[form].label}
            title={`${FORMS[form].label}: ${task.id}`}
            shortcut={shortcuts?.[form]}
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
