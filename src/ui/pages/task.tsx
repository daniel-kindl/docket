import { useMutation, useQuery } from '@tanstack/react-query';
import { useEffect, useRef, useState, type JSX, type ReactNode, type Ref } from 'react';
import { Link } from 'wouter';
import type {
  Activity,
  Category,
  Comment,
  FieldChange,
  LinkedTask,
  Priority,
  StatusName,
  Step,
  Task,
} from '../../shared/schemas.ts';
import { ApiError, leave, queries, sendFile } from '../api.ts';
import {
  Ending,
  QuestionPart,
  TaskActions,
  TaskHead,
  WriteAnswer,
  type MenuItem,
} from '../decision.tsx';
import { Checklist, EditTask, hasDraft, type EditStart } from '../edit.tsx';
import {
  CATEGORY_NAMES,
  formatDay,
  formatMinutes,
  IDEA_STATE_NAMES,
  milestoneWhen,
  PRIORITY_NAMES,
} from '../format.ts';
import { Icon } from '../icons.tsx';
import {
  ActorIcon,
  ActorLabel,
  DeletePart,
  Field,
  Images,
  Links,
  Markdown,
  Pending,
  PlainText,
  PriorityMark,
  Proof,
  PullRequests,
  SendForm,
  Time,
} from '../parts.tsx';
import { StatusForm } from '../statuses.tsx';
import { TimeEntries, TimeTotals, useTimer } from '../time.tsx';

/** The current step has the name of the status of the task. */
function Steps({ steps, status }: { steps: Step[]; status: StatusName }): JSX.Element {
  return (
    <ol className="steps" aria-label="Steps">
      {steps.map(({ category, state, by, minutes }) => {
        const name = state === 'current' ? status.name : CATEGORY_NAMES[category];
        return (
          <li
            key={category}
            className={state}
            aria-label={name}
            aria-current={state === 'current' ? 'step' : undefined}
          >
            <span className="line">
              <span className="strong">{name}</span>
              {minutes !== null && <span className="muted">{formatMinutes(minutes)}</span>}
            </span>
            {by !== null && <ActorLabel actor={by} />}
          </li>
        );
      })}
    </ol>
  );
}

function shortValue(field: FieldChange['field'], value: string): string {
  if (value === '') {
    return 'None';
  }
  if (field === 'category') {
    return CATEGORY_NAMES[value as Category];
  }
  if (field === 'priority') {
    return PRIORITY_NAMES[value as Priority];
  }
  return field === 'due' ? formatDay(value) : value;
}

/** Both values of a field. The long texts open with a click. */
function Change({ change }: { change: FieldChange }): JSX.Element {
  const { field } = change;
  if (!['title', 'description', 'checklist', 'links', 'pull_requests'].includes(field)) {
    return (
      <div className="muted">
        {shortValue(field, change.old)} → {shortValue(field, change.new)}
      </div>
    );
  }
  return (
    <details>
      <summary>Show the change</summary>
      <dl className="values">
        <dt>Before</dt>
        <dd>{change.old === '' ? 'None' : change.old}</dd>
        <dt>After</dt>
        <dd>{change.new === '' ? 'None' : change.new}</dd>
      </dl>
    </details>
  );
}

function ActivityList({ entries }: { entries: Activity[] }): JSX.Element {
  return (
    <ul className="activity" aria-label="Activity">
      {entries.map(({ number, by, at, text, details, change }) => (
        <li key={number}>
          <span className="entry">
            <ActorLabel actor={by} />
            <span className="what">{text}</span>
            <span className="muted">
              <Time at={at} />
            </span>
          </span>
          {change !== null && <Change change={change} />}
          {details.length > 0 && <div className="detail muted">{details.join('\n')}</div>}
        </li>
      ))}
    </ul>
  );
}

function TaskImages({ task }: { task: Task }): JSX.Element | null {
  return task.images.length === 0 ? null : (
    <section className="stack">
      <h2>Images</h2>
      <Images images={task.images}>
        {({ file, name, by, at }) => (
          <>
            <span className="cut">{name}</span>
            <span className="line">
              <ActorLabel actor={by} />
              <DeletePart path={`/api/files/${file}`} label="Delete image" name={name} />
            </span>
            <span className="muted">
              <Time at={at} />
            </span>
          </>
        )}
      </Images>
    </section>
  );
}

/** Comments that are not sent. They are still there after the owner edits the task. */
const unsent = new Map<string, string>();

function Comments({ task }: { task: Task }): JSX.Element {
  const fieldRef = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    // As a default value, the text would come back when the form is empty again.
    if (fieldRef.current !== null) {
      fieldRef.current.value = unsent.get(task.id) ?? '';
    }
  }, [task.id]);
  return (
    <section className="stack">
      {task.comments.length > 0 && <h2>Comments</h2>}
      {task.comments.length > 0 && (
        <ul className="comments" aria-label="Comments">
          {task.comments.map(({ number, by, at, text }: Comment) => (
            <li key={number}>
              <div className="line">
                <span className="entry">
                  <ActorLabel actor={by} />
                  <span className="muted">
                    <Time at={at} />
                  </span>
                </span>
                <DeletePart
                  path={`/api/comments/${number}`}
                  label="Delete comment"
                  name={String(number)}
                />
              </div>
              <Markdown text={text} />
            </li>
          ))}
        </ul>
      )}
      <SendForm
        path={`/api/tasks/${task.id}/comments`}
        label="Comment"
        tone="plain"
        onDone={() => {
          unsent.delete(task.id);
        }}
      >
        <Field label="Comment" name="text">
          <textarea
            name="text"
            rows={2}
            required
            ref={fieldRef}
            onChange={({ target }) => {
              unsent.set(task.id, target.value);
            }}
          />
        </Field>
      </SendForm>
    </section>
  );
}

function MoveForm({ task, close }: { task: Task; close: () => void }): JSX.Element {
  return (
    <SendForm
      path={`/api/tasks/${task.id}/move`}
      label="Move"
      cancelLabel="Back"
      onCancel={close}
      onDone={close}
    >
      <Field label="To" name="to">
        <select name="to">
          {task.moves.map((category) => (
            <option key={category} value={category}>
              {CATEGORY_NAMES[category]}
            </option>
          ))}
        </select>
      </Field>
    </SendForm>
  );
}

function DeleteForm({ task, close }: { task: Task; close: () => void }): JSX.Element {
  return (
    <SendForm
      method="DELETE"
      path={`/api/tasks/${task.id}`}
      label="Delete task"
      tone="danger"
      cancelLabel="Back"
      onCancel={close}
      onDone={() => {
        leave(`/tasks/${task.id}`, `/projects/${task.project.key}`);
      }}
    />
  );
}

/** One line of the facts. An empty one is not on the page. */
function Fact({
  name,
  isShown = true,
  children,
}: {
  name: string;
  isShown?: boolean;
  children: ReactNode;
}): JSX.Element | null {
  return isShown ? (
    <div>
      <dt>{name}</dt>
      <dd>{children}</dd>
    </div>
  ) : null;
}

function Linked({ tasks }: { tasks: LinkedTask[] }): JSX.Element {
  return (
    <ul className="linked">
      {tasks.map((task) => (
        <li key={task.id}>
          <Link href={`/tasks/${task.id}`}>
            {task.id} {task.title}
          </Link>{' '}
          <span className="muted">{task.status.name}</span>
        </li>
      ))}
    </ul>
  );
}

/** What is known about the task, beside its text. */
function Facts({ task }: { task: Task }): JSX.Element {
  const { milestone, holder } = task;
  const reviewer = task.steps.find(({ category }) => category === 'review')?.by ?? null;
  return (
    <dl>
      <Fact name="Status">{task.status.name}</Fact>
      <Fact name="Priority">
        {task.priority === 'normal' ? (
          PRIORITY_NAMES.normal
        ) : (
          <PriorityMark priority={task.priority} />
        )}
      </Fact>
      {task.due !== null && <Fact name="Due">{formatDay(task.due)}</Fact>}
      {milestone !== null && (
        <Fact name="Milestone">
          <Link
            className="goal-link"
            href={`/projects/${task.project.key}/milestones#milestone-${milestone.milestone}`}
          >
            {milestone.name}
          </Link>{' '}
          <span className="muted">
            {milestoneWhen(milestone)}
            {milestone.state === 'reached' && ' Reached'}
          </span>
        </Fact>
      )}
      {holder !== null && (
        <Fact name="Agent">
          <ActorLabel actor={holder} />
        </Fact>
      )}
      {reviewer !== null && (
        <Fact name="Reviewer">
          <ActorLabel actor={reviewer} />
        </Fact>
      )}
      <Fact name="Labels" isShown={task.labels.length > 0}>
        <ul className="labels" aria-label="Labels">
          {task.labels.map((label) => (
            <li key={label}>{label}</li>
          ))}
        </ul>
      </Fact>
      <Fact name="Blocked by" isShown={task.blocked_by.length > 0}>
        <Linked tasks={task.blocked_by} />
      </Fact>
      <Fact name="Blocks" isShown={task.blocks.length > 0}>
        <Linked tasks={task.blocks} />
      </Fact>
      <Fact name="Ideas" isShown={task.ideas.length > 0}>
        <ul className="linked">
          {task.ideas.map(({ number, state }) => (
            <li key={number}>
              <Link href={`/dump/${number}`}>Idea {number}</Link>{' '}
              <span className="muted">{IDEA_STATE_NAMES[state]}</span>
            </li>
          ))}
        </ul>
      </Fact>
      <Fact name="Time">
        <TimeTotals task={task} />
      </Fact>
      <Fact name="Created by">
        <ActorLabel actor={task.created_by} />{' '}
        <span className="muted">
          <Time at={task.created_at} />
        </span>
      </Fact>
    </dl>
  );
}

const ADD: { label: string; start: EditStart }[] = [
  { label: 'Label', start: 'labels' },
  { label: 'Link', start: 'links' },
  { label: 'Blocker', start: 'blocked_by' },
  { label: 'Pull request', start: 'pull_requests' },
];

/** What the task does not have yet. All but an image opens the form at its field. */
function AddMore({
  task,
  onEdit,
}: {
  task: Task;
  onEdit: (start: EditStart) => void;
}): JSX.Element {
  const { mutate, isPending, error } = useMutation({
    mutationFn: async (file: File) => sendFile(`/api/tasks/${task.id}/images`, file),
  });
  return (
    <section>
      <h2>Add</h2>
      <div className="buttons">
        {ADD.map(({ label, start }) => (
          <button
            key={start}
            type="button"
            className="button"
            onClick={() => {
              onEdit(start);
            }}
          >
            {label}
          </button>
        ))}
        <label className="button file">
          Image
          <input
            type="file"
            aria-label="Add image"
            accept="image/png,image/jpeg,image/gif,image/webp"
            disabled={isPending}
            onChange={({ target }) => {
              const file = target.files?.[0];
              if (file !== undefined) {
                mutate(file);
              }
              // The same file can be selected again after an error.
              target.value = '';
            }}
          />
        </label>
      </div>
      {error !== null && (
        <p className="danger" role="alert">
          {error.message}
        </p>
      )}
    </section>
  );
}

/** The text of the task, with what the owner can do next below it. */
function TaskSheet({
  task,
  editRef,
  onEdit,
}: {
  task: Task;
  editRef: Ref<HTMLButtonElement>;
  onEdit: (start: EditStart) => void;
}): JSX.Element {
  const [answer, setAnswer] = useState<string>();
  const timer = useTimer(task);
  const { question, holder } = task;
  const note = holder === null ? undefined : task.notes[0];
  const items: MenuItem[] = [
    ...(task.timer_runs
      ? []
      : [
          {
            label: 'Start timer',
            onSelect: () => {
              timer.mutate();
            },
          },
        ]),
    ...(task.status_choices.length === 0
      ? []
      : [
          {
            label: 'Status',
            title: `Status of ${task.id}`,
            dialog: (close: () => void) => <StatusForm task={task} close={close} />,
          },
        ]),
    ...(task.moves.length === 0
      ? []
      : [
          {
            label: 'Move',
            title: `Move ${task.id}`,
            dialog: (close: () => void) => <MoveForm task={task} close={close} />,
          },
        ]),
    {
      label: 'Delete',
      isLast: true,
      title: `Delete ${task.id}: ${task.title}`,
      dialog: (close) => <DeleteForm task={task} close={close} />,
    },
  ];
  return (
    <section className="decision" aria-label={task.id}>
      <div className="content">
        <Link href="/board" className="back">
          <Icon name="back" />
          Board
        </Link>
        <TaskHead task={task} level="h1">
          <Steps steps={task.steps} status={task.status} />
          {note !== undefined && (
            <div className="meta note">
              <ActorIcon actor={note.by} />
              <PlainText text={note.text} />
            </div>
          )}
        </TaskHead>
        <Ending task={task} />
        {question !== null && <QuestionPart question={question} onAnswer={setAnswer} />}
        {task.handover !== null && (
          <section className="stack">
            <h2>Hand-over</h2>
            <Proof task={task} />
          </section>
        )}
        <TaskImages task={task} />
        {task.pull_requests.length > 0 && (
          <section>
            <h2>Pull requests</h2>
            <PullRequests pulls={task.pull_requests} />
          </section>
        )}
        {task.description === '' ? (
          <button
            type="button"
            className="button quiet"
            onClick={() => {
              onEdit('description');
            }}
          >
            <Icon name="add" />
            Add a description
          </button>
        ) : (
          <section>
            <h2>Description</h2>
            <Markdown text={task.description} />
          </section>
        )}
        {task.checklist.length > 0 && <Checklist task={task} />}
        {task.links.length > 0 && <Links links={task.links} />}
        <TimeEntries entries={task.time_entries} />
        <Comments task={task} />
        <section className="stack">
          <h2>Activity</h2>
          <ActivityList entries={task.activity} />
        </section>
      </div>
      <div className="bar">
        {question !== null && (
          <WriteAnswer task={task.id} question={question} answer={answer} onChange={setAnswer} />
        )}
        <TaskActions task={task} items={items}>
          <button
            ref={editRef}
            type="button"
            className="button"
            onClick={() => {
              onEdit('title');
            }}
          >
            Edit
          </button>
          {task.timer_runs && (
            <button
              type="button"
              className="button"
              disabled={timer.isPending}
              onClick={() => {
                timer.mutate();
              }}
            >
              Stop timer
            </button>
          )}
        </TaskActions>
        {timer.error !== null && (
          <span className="danger" role="alert">
            {timer.error.message}
          </span>
        )}
      </div>
    </section>
  );
}

function OpenTask({ task }: { task: Task }): JSX.Element {
  // What the owner did not save is there again.
  const [start, setStart] = useState<EditStart | undefined>(() =>
    hasDraft(task.id) ? 'title' : undefined,
  );
  const editRef = useRef<HTMLButtonElement>(null);
  const wasEditingRef = useRef(false);
  useEffect(() => {
    if (start === undefined && wasEditingRef.current) {
      editRef.current?.focus();
    }
    wasEditingRef.current = start !== undefined;
  }, [start]);
  return (
    <div className="task">
      <title>{`${task.id} ${task.title} · Docket`}</title>
      {start === undefined ? (
        <TaskSheet task={task} editRef={editRef} onEdit={setStart} />
      ) : (
        <EditTask
          task={task}
          start={start}
          onClose={() => {
            setStart(undefined);
          }}
        />
      )}
      <aside className="rail" aria-label="Facts">
        <Facts task={task} />
        {start === undefined && <AddMore task={task} onEdit={setStart} />}
      </aside>
    </div>
  );
}

export function TaskPage({ id }: { id: string }): JSX.Element {
  const { data: task, error } = useQuery(queries.task(id));
  // A task that was deleted a moment ago is still in the memory of the page.
  if (task === undefined || (error instanceof ApiError && error.status === 404)) {
    return <Pending error={error} />;
  }
  return <OpenTask key={task.id} task={task} />;
}
