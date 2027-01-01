import { useMutation, useQuery } from '@tanstack/react-query';
import { useEffect, useRef, useState, type JSX, type ReactNode, type Ref } from 'react';
import { Link } from 'wouter';
import type { LinkedTask, Task } from '../../shared/schemas.ts';
import { ApiError, leave, queries, send, sendFile } from '../api.ts';
import { promptOf, YouMark } from '../arrange.tsx';
import { CopyPrompt } from '../copy.tsx';
import {
  Ending,
  MoreActions,
  QuestionPart,
  SendAnswer,
  TaskActions,
  TaskHead,
  type MenuItem,
} from '../decision.tsx';
import { Checklist, EditTask, hasDraft, ValueForm, type EditStart } from '../edit.tsx';
import { formatMinutes, IDEA_STATE_NAMES, milestoneWhen } from '../format.ts';
import { ActivityList } from '../activity.tsx';
import { useKeptFocus } from '../kept-focus.ts';
import { useIsPhone } from '../media.ts';
import { MoveForm, sendMove } from '../move-to.tsx';
import { FieldArea } from '../form.tsx';
import {
  ActorLabel,
  DeletePart,
  DialogButton,
  Images,
  Links,
  Markdown,
  Pending,
  PriorityMark,
  Proof,
  PullRequests,
  SendForm,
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

function MoveTask({ task, close }: { task: Task; close: () => void }): JSX.Element {
  return (
    <MoveForm
      moves={task.moves}
      draft={`send-back ${task.id}`}
      onMove={async ({ column }, comment) =>
        sendMove(task.id, column, {
          isPriority: false,
          ...(comment === undefined ? {} : { comment }),
        })
      }
      close={close}
    />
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
function Facts({
  task,
  onEdit,
}: {
  task: Task;
  onEdit: ((start: EditStart) => void) | undefined;
}): JSX.Element {
  const { milestone, holder, status, category, minutes } = task;
  const isFinished = category === 'completed' || category === 'cancelled';
  const reviewer = task.steps.find(({ category }) => category === 'review')?.by ?? null;
  return (
    <aside aria-label="Facts">
      <dl>
        <Fact name="Status">
          <span className="strong task-status">{status.name}</span>
          {!isFinished && <span className="muted"> for {formatMinutes(minutes)}</span>}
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
        <Fact name="Priority">
          <PriorityMark priority={task.priority} />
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
        {task.handover !== null && task.handover.revision !== null && (
          <Fact name="Revision">
            <code>{task.handover.revision}</code>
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
    ...(task.checklist.length === 0 ? [{ label: 'Checklist', start: 'checklist' as const }] : []),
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
          ...(task.moves.length > 0
            ? [
                {
                  label: 'Move',
                  title: `Move ${task.id}`,
                  dialog: (close: () => void) => <MoveTask task={task} close={close} />,
                },
              ]
            : []),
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
    {
      label: 'Delete',
      isLast: true,
      title: `Delete ${task.id}: ${task.title}`,
      dialog: (close) => <DeleteForm task={task} close={close} />,
    },
  ];
  return (
    <div className="actions">
      {task.startable && (
        <CopyPrompt text={promptOf(task)} label="Copy for T3" className="button main" />
      )}
      <TaskActions task={task} items={items}>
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
            {task.moves.length > 0 && (
              <DialogButton label="Move" title={`Move ${task.id}`}>
                {(close) => <MoveTask task={task} close={close} />}
              </DialogButton>
            )}
          </>
        )}
      </TaskActions>
      {error !== null && (
        <span className="danger" role="alert">
          {error.message}
        </span>
      )}
    </div>
  );
}

function TaskText({ task }: { task: Task }): JSX.Element {
  const { question } = task;
  return (
    <section className="stack" aria-label={task.id}>
      <Ending task={task} />
      {question !== null && (
        <QuestionPart task={task.id} question={question}>
          <div className="actions">
            <SendAnswer task={task.id} question={question.number} />
          </div>
        </QuestionPart>
      )}
      {task.handover !== null && (
        <section className="stack">
          <h2 className="hidden-text">Hand-over</h2>
          <Proof task={task} />
        </section>
      )}
      {task.description !== '' && (
        <section className={task.handover === null ? 'lead' : ''}>
          <h2 className={task.handover === null ? 'hidden-text' : ''}>Description</h2>
          <Markdown text={task.description} />
        </section>
      )}
      {task.checklist.length > 0 && <Checklist task={task} />}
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
      {start === undefined && <TaskHead task={task} level="h1" headingRef={headingRef} isPage />}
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
