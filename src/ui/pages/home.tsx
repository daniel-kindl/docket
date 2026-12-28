import { useMutation } from '@tanstack/react-query';
import { use, useEffect, useRef, type JSX, type ReactNode, type RefObject } from 'react';
import { Link } from 'wouter';
import type { Actor, Home, Task } from '../../shared/schemas.ts';
import { ActivityList } from '../activity.tsx';
import { leave, send } from '../api.ts';
import { Ending, QuestionPart, TaskActions, TaskHead } from '../decision.tsx';
import { formatMinutes, formatWork, milestoneWhen } from '../format.ts';
import { useIsPhone } from '../nav.tsx';
import { WriteTaskContext } from '../quick.tsx';
import {
  ActorLabel,
  Images,
  Markdown,
  Pending,
  PlainText,
  Proof,
  PullRequests,
} from '../parts.tsx';
import { InboxContext, Waiting } from '../waiting.tsx';

/** What needs nothing of the owner: a name, and a line for each task. */
function Quiet({
  title,
  name = title,
  children,
}: {
  title: string;
  /** What the list is called. */
  name?: string;
  children: ReactNode;
}): JSX.Element {
  return (
    <section className="part">
      <h2>{title}</h2>
      <ul aria-label={name}>{children}</ul>
    </section>
  );
}

function ReopenButton({ id }: { id: string }): JSX.Element {
  const { mutate, isPending, error } = useMutation({
    mutationFn: async () => send('POST', `/api/tasks/${id}/reopen`),
    onSuccess: () => {
      leave(`/waiting/${id}`, '/');
    },
  });
  return (
    <>
      <button
        type="button"
        className="button quiet"
        aria-label={`Reopen ${id}`}
        disabled={isPending}
        onClick={() => {
          mutate();
        }}
      >
        Reopen
      </button>
      {error !== null && (
        <span className="danger" role="alert">
          {error.message}
        </span>
      )}
    </>
  );
}

const ENDINGS: {
  name: string;
  list: 'cancelled' | 'reopened' | 'completed';
  of: (task: Task) => { by: Actor; reason?: string } | null;
}[] = [
  { name: 'Cancelled', list: 'cancelled', of: ({ cancellation }) => cancellation },
  { name: 'Reopened', list: 'reopened', of: ({ reopening }) => reopening },
  { name: 'Completed', list: 'completed', of: ({ completion }) => completion },
];

/** What agents ended or reopened in the last seven days. It waits for nobody. */
function ByAgents({ data, current }: { data: Home; current: string | undefined }): JSX.Element {
  return (
    <>
      {ENDINGS.filter(({ list }) => data[list].length > 0).map(({ name, list, of }) => (
        <Quiet key={list} title={`${name} this week`} name={`${name} by agents`}>
          {data[list].map((task) => {
            const ending = of(task);
            return (
              <li key={task.id}>
                <div>
                  <Link
                    href={`/waiting/${task.id}`}
                    className="strong"
                    aria-current={task.id === current ? 'true' : undefined}
                  >
                    {task.title}
                  </Link>
                  {ending !== null && <ActorLabel actor={ending.by} />}
                  <PlainText text={ending?.reason ?? ''} />
                </div>
                {task.actions.includes('reopen') && <ReopenButton id={task.id} />}
              </li>
            );
          })}
        </Quiet>
      ))}
    </>
  );
}

function AtWork({ tasks }: { tasks: Task[] }): JSX.Element {
  return (
    <Quiet title="At work">
      {tasks.map((task) => (
        <li key={task.id}>
          <div>
            <Link href={`/tasks/${task.id}`} className="strong">
              {task.title}
            </Link>
            {task.holder !== null && <ActorLabel actor={task.holder} />}
            {task.stale && <span className="danger">Stale</span>}
          </div>
          <span>
            {task.status.name}, {formatMinutes(task.minutes)}
          </span>
        </li>
      ))}
    </Quiet>
  );
}

/** What the owner needs only sometimes to accept a task. */
function SmallFacts({ task }: { task: Task }): JSX.Element | null {
  const { handover, milestone, time } = task;
  const facts = [
    { name: 'Revision', value: handover?.revision ?? '' },
    {
      name: 'Milestone',
      value:
        milestone === null
          ? ''
          : [milestone.name, milestoneWhen(milestone)].filter((part) => part !== '').join(', '),
    },
    { name: 'Agents worked', value: time.working === 0 ? '' : formatWork(time.working) },
  ].filter(({ value }) => value !== '');
  return facts.length === 0 ? null : (
    <dl className="small-facts">
      {facts.map(({ name, value }) => (
        <div key={name}>
          <dt>{name}</dt>
          <dd>{value}</dd>
        </div>
      ))}
    </dl>
  );
}

/** Tall pictures leave room for the text beside them. A wide one needs the room itself. */
const isTall = ({ width, height }: Task['images'][number]): boolean => height > width;

type Heading = RefObject<HTMLHeadingElement | null>;

function Entry({
  task,
  isOpened,
  headingRef,
}: {
  task: Task;
  isOpened: boolean;
  headingRef: Heading;
}): JSX.Element {
  useEffect(() => {
    const heading = headingRef.current;
    // What the owner opened on the page is above the list. On the phone, it is also gone from it.
    // The list in the sidebar keeps the focus.
    const isFromPage = heading?.closest('.inbox')?.contains(document.activeElement) === true;
    if (isOpened && (isFromPage || matchMedia('(max-width: 800px)').matches)) {
      heading?.focus();
    }
  }, [isOpened, task.id, headingRef]);
  const { question, images, description } = task;
  const onDone = (): void => {
    leave(`/waiting/${task.id}`, '/');
  };
  const actions = (
    <div className="actions">
      <TaskActions task={task} onDone={onDone} items={[]}>
        <Link href={`/tasks/${task.id}`} className="button quiet">
          Open task
        </Link>
      </TaskActions>
    </div>
  );
  return (
    <section className="entry-open" aria-label={task.id}>
      <TaskHead task={task} level="h2" headingRef={headingRef} />
      {question === null ? (
        <div className={images.length === 0 ? '' : images.every(isTall) ? 'beside tall' : 'beside'}>
          <Images images={images} />
          <div className="stack">
            <Ending task={task} />
            <Proof task={task} />
            <PullRequests pulls={task.pull_requests} />
            {actions}
            <SmallFacts task={task} />
            {description !== '' && (
              <details>
                <summary>Description</summary>
                <Markdown text={description} />
              </details>
            )}
            <details>
              <summary>
                Activity <span className="muted">{task.activity.length}</span>
              </summary>
              <ActivityList entries={task.activity} />
            </details>
          </div>
        </div>
      ) : (
        <div className="stack">
          <QuestionPart task={task.id} question={question} onDone={onDone} />
          {description !== '' && (
            <div className="lead">
              <Markdown text={description} />
            </div>
          )}
          <Images images={images} />
          <PullRequests pulls={task.pull_requests} />
          {actions}
        </div>
      )}
    </section>
  );
}

function Clear({ data, headingRef }: { data: Home; headingRef: Heading }): JSX.Element {
  const writeTask = use(WriteTaskContext);
  return (
    <section className="entry-open">
      <h2 className="title" ref={headingRef} tabIndex={-1}>
        {data.has_tasks ? 'Nothing waits for you' : 'Write your first task'}
      </h2>
      {!data.has_tasks && (
        <div className="actions">
          <button type="button" className="button main" onClick={writeTask}>
            New task
          </button>
        </div>
      )}
    </section>
  );
}

export function HomePage(): JSX.Element {
  const inbox = use(InboxContext);
  const isPhone = useIsPhone();
  const { data, error, task, isOpened } = inbox;
  const headingRef = useRef<HTMLHeadingElement>(null);
  const focusedRef = useRef<Element>(undefined);
  useEffect(() => {
    // A decision takes its button away. Without this, the keyboard starts at the top again.
    if (focusedRef.current?.isConnected === false) {
      focusedRef.current = undefined;
      if (document.activeElement === document.body) {
        headingRef.current?.focus();
      }
    }
  });
  return (
    <div
      className="inbox"
      onFocus={({ target }) => {
        focusedRef.current = target;
      }}
    >
      <title>Inbox · Docket</title>
      <h1 className="hidden-text">Inbox</h1>
      {data === undefined ? (
        <Pending error={error} />
      ) : (
        <>
          {task === undefined ? (
            <Clear data={data} headingRef={headingRef} />
          ) : (
            <Entry key={task.id} task={task} isOpened={isOpened} headingRef={headingRef} />
          )}
          {isPhone && <Waiting inbox={inbox} hasCurrent={false} />}
          {data.working.length > 0 && <AtWork tasks={data.working} />}
          {!data.has_keys && (
            <section className="part">
              <h2>At work</h2>
              <div>
                <Link href="/settings" className="button">
                  Connect an agent
                </Link>
              </div>
            </section>
          )}
          <ByAgents data={data} current={task?.id} />
        </>
      )}
    </div>
  );
}
