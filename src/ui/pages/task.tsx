import { useMutation, useQuery } from '@tanstack/react-query';
import { useEffect, useRef, useState, type JSX, type ReactNode, type Ref } from 'react';
import { Link } from 'wouter';
import type { Category, LinkedTask, Note, Task, TaskState } from '../../shared/schemas.ts';
import { ApiError, leave, queries, send, sendFile } from '../api.ts';
import { MergeMark, promptOf, STATE_NAMES, YouMark } from '../arrange.tsx';
import { CopyPrompt } from '../copy.tsx';
import { MoreActions, type MenuItem } from '../more-actions.tsx';
import { Checklist, EditTask, hasDraft, ValueForm, type EditStart } from '../edit.tsx';
import { CATEGORY_NAMES, IDEA_STATE_NAMES, milestoneWhen } from '../format.ts';
import { ActivityList } from '../activity.tsx';
import { useKeptFocus } from '../kept-focus.ts';
import { useIsPhone } from '../media.ts';
import { FieldArea } from '../form.tsx';
import {
  ActorLabel,
  DeletePart,
  Field,
  Images,
  Links,
  Markdown,
  Pending,
  PriorityMark,
  PullRequests,
  Reason,
  SendForm,
  StaleMark,
  Time,
  DueMark,
} from '../parts.tsx';
import { TimeEntries, TimeTotals, useTimer } from '../time.tsx';
import { ProjectWay } from '../way.tsx';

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

function CommentForm({ task }: { task: string }): JSX.Element {
  return (
    <SendForm
      path={`/api/tasks/${task}/comments`}
      label="Send"
      tone="plain"
      draft={`comment ${task}`}
    >
      <FieldArea name="text">
        <textarea name="text" aria-label="Comment" placeholder="Comment" rows={1} required />
      </FieldArea>
    </SendForm>
  );
}

function CancelForm({ task, close }: { task: string; close: () => void }): JSX.Element {
  return (
    <SendForm
      path={`/api/tasks/${task}/cancel`}
      label="Cancel task"
      draft={`cancel ${task}`}
      tone="danger"
      cancelLabel="Back"
      onCancel={close}
      onDone={close}
    >
      <Field label="Reason" name="reason">
        <textarea name="reason" rows={4} />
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
          <span className="muted">
            {task.category === 'cancelled' ? 'Cancelled' : STATE_NAMES[stateOf(task)]}
          </span>
        </li>
      ))}
    </ul>
  );
}

/** What is known about the task, beside its text. */
function Facts({
  task,
  onEdit,
}: {
  task: Task;
  onEdit: ((start: EditStart) => void) | undefined;
}): JSX.Element {
  const { milestone, holder, status, category, priority } = task;
  return (
    <aside aria-label="Facts">
      <dl>
        <Fact name="Status" isShown={status.name !== CATEGORY_NAMES[category]}>
          {status.name}
        </Fact>
        {holder !== null && (
          <Fact name="Agent">
            <ActorLabel actor={holder} />
          </Fact>
        )}
        {task.for_owner && (
          <Fact name="For">
            <YouMark />
          </Fact>
        )}
        <Fact name="Priority" isShown={priority !== 'normal'}>
          <PriorityMark priority={priority} />
        </Fact>
        {task.due !== null && (
          <Fact name="Due">
            <DueMark task={task} isNamed />
          </Fact>
        )}
        {milestone !== null && (
          <Fact name="Milestone">
            <Link
              className="goal-link"
              href={`/projects/${task.project.key}?milestone=${milestone.milestone}`}
            >
              {milestone.name}
            </Link>{' '}
            <span className="muted">
              {milestoneWhen(milestone)}
              {milestone.state === 'reached' && ' Reached'}
            </span>
          </Fact>
        )}
        <Fact name="Labels" isShown={task.labels.length > 0}>
          <ul className="labels" aria-label="Labels">
            {task.labels.map((label) => (
              <li key={label}>{label}</li>
            ))}
          </ul>
        </Fact>
        <Fact name="After" isShown={task.blocked_by.length > 0}>
          <Linked tasks={task.blocked_by} />
        </Fact>
        <Fact name="Before" isShown={task.blocks.length > 0}>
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
        <Fact name="Created by">
          <ActorLabel actor={task.created_by} />{' '}
          <span className="muted">
            <Time at={task.created_at} />
          </span>
        </Fact>
      </dl>
      <TimeTotals task={task} />
      {onEdit !== undefined && (
        <div className="actions">
          <AddMenu task={task} onEdit={onEdit} />
        </div>
      )}
    </aside>
  );
}

const ADD: { label: string; start: EditStart }[] = [
  { label: 'Label', start: 'labels' },
  { label: 'Link', start: 'links' },
  { label: 'Blocker', start: 'blocked_by' },
  { label: 'Pull request', start: 'pull_requests' },
];

/** What the task can get. All but an image opens the form at its field. */
function AddMenu({
  task,
  onEdit,
}: {
  task: Task;
  onEdit: (start: EditStart) => void;
}): JSX.Element {
  const inputRef = useRef<HTMLInputElement>(null);
  const { mutate, isPending, error } = useMutation({
    mutationFn: async (file: File) => sendFile(`/api/tasks/${task.id}/images`, file),
  });
  const items = [
    ...(task.description === '' ? [{ label: 'Description', start: 'description' as const }] : []),
    ...(task.checklist.length === 0 ? [{ label: 'Done when', start: 'checklist' as const }] : []),
    ...ADD,
  ].map(({ label, start }) => ({
    label,
    onSelect: () => {
      onEdit(start);
    },
  }));
  return (
    <>
      <MoreActions
        label="Add"
        name="Add to the task"
        items={[
          ...items,
          ...(isPending
            ? []
            : [
                {
                  label: 'Image',
                  onSelect: () => {
                    inputRef.current?.click();
                  },
                },
              ]),
        ]}
      />
      <input
        ref={inputRef}
        type="file"
        hidden
        aria-label="Add image"
        accept="image/png,image/jpeg,image/gif,image/webp"
        onChange={({ target }) => {
          const file = target.files?.[0];
          if (file !== undefined) {
            mutate(file);
          }
          // The same file can be selected again after an error.
          target.value = '';
        }}
      />
      {error !== null && (
        <span className="danger" role="alert">
          {error.message}
        </span>
      )}
    </>
  );
}

function Actions({
  task,
  editRef,
  onEdit,
}: {
  task: Task;
  editRef: Ref<HTMLButtonElement>;
  onEdit: (start: EditStart) => void;
}): JSX.Element {
  const timer = useTimer(task);
  const isPhone = useIsPhone();
  const setForOwner = useMutation({
    mutationFn: async (isFor: boolean) =>
      send('PATCH', `/api/tasks/${task.id}`, { changes: { for_owner: isFor } }),
  });
  const error = timer.error ?? setForOwner.error;
  const timerName = task.timer_runs ? 'Stop timer' : 'Start timer';
  const items: MenuItem[] = [
    // The line of the phone has room for the menu and the next step.
    ...(isPhone
      ? [
          {
            label: 'Edit',
            onSelect: () => {
              onEdit('title');
            },
          },
          {
            label: timerName,
            onSelect: () => {
              timer.mutate();
            },
          },
        ]
      : []),
    {
      label: 'Priority',
      title: `Priority of ${task.id}`,
      dialog: (close: () => void) => <ValueForm task={task} name="priority" close={close} />,
    },
    {
      label: 'Due date',
      title: `Due date of ${task.id}`,
      dialog: (close: () => void) => <ValueForm task={task} name="due" close={close} />,
    },
    {
      label: task.for_owner ? 'Let agents do it' : 'Only you can do it',
      onSelect: () => {
        setForOwner.mutate(!task.for_owner);
      },
    },
    ...(stateOf(task) === 'done'
      ? []
      : [
          {
            label: 'Cancel task',
            title: `Cancel ${task.id}`,
            dialog: (close: () => void) => <CancelForm task={task.id} close={close} />,
          },
        ]),
    {
      label: 'Delete',
      title: `Delete ${task.id}: ${task.title}`,
      dialog: (close: () => void) => <DeleteForm task={task} close={close} />,
    },
  ];
  return (
    <div className="actions">
      {!isPhone && (
        <>
          <button
            type="button"
            className="button"
            disabled={timer.isPending}
            onClick={() => {
              timer.mutate();
            }}
          >
            {timerName}
          </button>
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
        </>
      )}
      <MoreActions items={items} />
      {error !== null && (
        <span className="danger" role="alert">
          {error.message}
        </span>
      )}
    </div>
  );
}

const STATE_OF: Record<Category, TaskState> = {
  backlog: 'later',
  ready: 'next',
  active: 'doing',
  completed: 'done',
  cancelled: 'done',
};
const stateOf = ({ category }: Pick<Task, 'category'>): TaskState => STATE_OF[category];

/** The state of the task, and the owner's way to another one. */
function StateChoice({ task }: { task: Task }): JSX.Element {
  const { mutate, isPending, variables, error } = useMutation({
    mutationFn: async (to: TaskState) => send('POST', `/api/tasks/${task.id}/state`, { to }),
  });
  const current = isPending ? variables : stateOf(task);
  return (
    <>
      <div className="segments" role="group" aria-label="State">
        {(['later', 'next', 'doing', 'done'] as const).map((state) => (
          <button
            key={state}
            type="button"
            aria-current={state === current ? 'true' : undefined}
            onClick={() => {
              if (!isPending && state !== current) {
                mutate(state);
              }
            }}
          >
            {STATE_NAMES[state]}
          </button>
        ))}
      </div>
      {error !== null && (
        <span className="danger" role="alert">
          {error.message}
        </span>
      )}
    </>
  );
}

function TaskHead({
  task,
  headingRef,
}: {
  task: Task;
  headingRef: Ref<HTMLHeadingElement>;
}): JSX.Element {
  const { title, blocked, stale, silent, waits_for_merge } = task;
  const warnings = [...new Set(task.pull_requests.flatMap((pull) => pull.warnings))];
  return (
    <div className="task-head">
      <h1 className="title" ref={headingRef} tabIndex={-1}>
        {title}
      </h1>
      {(blocked || stale || waits_for_merge) && (
        <div className="meta">
          {blocked && <span className="strong">Blocked</span>}
          {stale && silent !== null && <StaleMark silent={silent} />}
          <MergeMark task={{ waits_for_merge, warnings }} />
        </div>
      )}
      <div className="task-state">
        {task.startable && (
          <CopyPrompt text={promptOf(task)} label="Copy for T3" className="button main" />
        )}
        <StateChoice task={task} />
      </div>
    </div>
  );
}

/** Who ended or reopened a task, and why. */
function Ending({ task }: { task: Task }): JSX.Element {
  const { cancellation, reopening, completion } = task;
  return (
    <>
      {cancellation !== null && <Reason label="Cancelled" value={cancellation} />}
      {reopening !== null && <Reason label="Reopened" value={reopening} />}
      {completion !== null && (
        <span className="fact muted">
          Done by <ActorLabel actor={completion.by} /> <Time at={completion.at} />
        </span>
      )}
    </>
  );
}

const SHOWN_NOTES = 3;

function NoteList({ notes }: { notes: Note[] }): JSX.Element {
  return (
    <ul className="notes">
      {notes.map(({ by, at, text }, index) => (
        // Two notes can have the same words and the same moment.
        <li key={`${notes.length - index} ${at}`}>
          <Markdown text={text} />
          <span className="entry muted">
            <ActorLabel actor={by} />
            <Time at={at} />
          </span>
        </li>
      ))}
    </ul>
  );
}

/** What the agents wrote about the work, the newest first. */
function Notes({ notes }: { notes: Note[] }): JSX.Element | null {
  const earlier = notes.slice(SHOWN_NOTES);
  return notes.length === 0 ? null : (
    <section aria-label="Notes">
      <h2>Notes</h2>
      <NoteList notes={notes.slice(0, SHOWN_NOTES)} />
      {earlier.length > 0 && (
        <details>
          <summary>{earlier.length} earlier</summary>
          <NoteList notes={earlier} />
        </details>
      )}
    </section>
  );
}

function TaskText({ task }: { task: Task }): JSX.Element {
  return (
    <section className="stack" aria-label={task.id}>
      <Ending task={task} />
      {task.description !== '' && (
        <section className="lead">
          <h2 className="hidden-text">Description</h2>
          <Markdown text={task.description} />
        </section>
      )}
      {task.checklist.length > 0 && <Checklist task={task} />}
      <Notes notes={task.notes} />
      {task.links.length > 0 && <Links links={task.links} />}
      <TaskImages task={task} />
      {task.pull_requests.length > 0 && (
        <section>
          <h2>Pull requests</h2>
          <PullRequests pulls={task.pull_requests} />
        </section>
      )}
    </section>
  );
}

function Talk({ task }: { task: Task }): JSX.Element {
  return (
    <div className="talk">
      <section>
        <h2>Activity</h2>
        <CommentForm task={task.id} />
        <ActivityList task={task} />
      </section>
      <TimeEntries entries={task.time_entries} />
    </div>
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
      (editRef.current ?? document.querySelector<HTMLElement>('.task h1'))?.focus();
    }
    wasEditingRef.current = start !== undefined;
  }, [start]);
  // After the effect above, so that the end of the form goes to its button.
  const { headingRef, onFocus } = useKeptFocus();
  return (
    <div className="task" onFocus={onFocus}>
      <title>{`${task.id} ${task.title} · Docket`}</title>
      <ProjectWay project={task.project} here={task.id}>
        {start === undefined && <Actions task={task} editRef={editRef} onEdit={setStart} />}
      </ProjectWay>
      {start === undefined && <TaskHead task={task} headingRef={headingRef} />}
      <div className="task-parts">
        {start === undefined ? (
          <>
            <TaskText task={task} />
            <Talk task={task} />
          </>
        ) : (
          <EditTask
            task={task}
            start={start}
            onClose={() => {
              setStart(undefined);
            }}
          />
        )}
        <Facts task={task} onEdit={start === undefined ? setStart : undefined} />
      </div>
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
