import { use, useEffect, useState, type JSX, type ReactNode, type RefObject } from 'react';
import { Link, useLocation } from 'wouter';
import type { Actor, Home, Task } from '../../shared/schemas.ts';
import { ActivityList } from '../activity.tsx';
import { leave } from '../api.ts';
import { chunk } from '../chunk.tsx';
import { Claims } from '../claims.tsx';
import { Ending, QuestionPart, SendAnswer, TaskActions, TaskHead } from '../decision.tsx';
import { actorName, formatMinutes } from '../format.ts';
import { Week } from '../week.tsx';
import { useKeptFocus } from '../kept-focus.ts';
import { useSingleKey } from '../keys.ts';
import { useIsNarrow } from '../media.ts';
import {
  ActorIcon,
  ActorLabel,
  Images,
  Markdown,
  NotTested,
  Pending,
  PlainText,
  PriorityMark,
  PullRequests,
  DueMark,
} from '../parts.tsx';
import { focusInPlace } from '../place.ts';
import { splitSteps, StepList } from '../steps.tsx';
import { InboxContext, Waiting, type Inbox } from '../waiting.tsx';
import { ProjectWay } from '../way.tsx';

// Only an empty Docket has it.
const First = chunk('first', async () => (await import('../first.tsx')).First);

const ENDINGS: {
  name: string;
  list: 'cancelled' | 'reopened' | 'completed';
  of: (task: Task) => { by: Actor; reason?: string } | null;
}[] = [
  { name: 'Cancelled', list: 'cancelled', of: ({ cancellation }) => cancellation },
  { name: 'Reopened', list: 'reopened', of: ({ reopening }) => reopening },
  { name: 'Completed', list: 'completed', of: ({ completion }) => completion },
];

/** What needs nothing of the owner now: a name, and a link for each task. */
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
    <section>
      <h2>{title}</h2>
      <ul className="waiting-list" aria-label={name}>
        {children}
      </ul>
    </section>
  );
}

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
                <Link
                  href={`/waiting/${task.id}`}
                  aria-current={task.id === current ? 'true' : undefined}
                >
                  {ending === null ? <span /> : <ActorIcon actor={ending.by} />}
                  <span className="strong">{task.title}</span>
                  <PlainText text={ending?.reason ?? ''} />
                </Link>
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
      {tasks.map(({ id, title, holder, stale, status, minutes }) => (
        <li key={id}>
          <Link href={`/tasks/${id}`}>
            {holder === null ? <span /> : <ActorIcon actor={holder} />}
            <span className="strong">{title}</span>
            <span className="muted">{formatMinutes(minutes)}</span>
            <span className="marks">
              {stale && <span className="danger">Stale</span>}
              <span>{status.name}</span>
            </span>
          </Link>
        </li>
      ))}
    </Quiet>
  );
}

type Heading = RefObject<HTMLHeadingElement | null>;

/** What the agent did, and how the owner can see that it is right. */
function Evidence({
  task,
  children,
}: {
  task: Task;
  /** How to check it. */
  children: ReactNode;
}): JSX.Element {
  const { handover, images, pull_requests } = task;
  return (
    <>
      {handover !== null && (
        <div className="lead">
          <Markdown text={handover.summary} />
        </div>
      )}
      <Images images={images} />
      {children}
      <PullRequests pulls={pull_requests} />
      {handover !== null && (
        <p className="proved">
          {handover.review.reviewer !== actorName(handover.review.by) &&
            `${handover.review.reviewer} `}
          <ActorLabel actor={handover.review.by} /> approved
        </p>
      )}
    </>
  );
}

const SHORTCUTS = { complete: 'c', send_back: 's' };

function Entry({
  inbox: { waiting, isOpened },
  task,
  headingRef,
}: {
  inbox: Inbox;
  task: Task;
  headingRef: Heading;
}): JSX.Element {
  useEffect(() => {
    // The list beside the entry keeps the focus.
    if (isOpened && (document.activeElement?.closest('.queue') ?? null) === null) {
      focusInPlace(headingRef.current);
    }
  }, [isOpened, task.id, headingRef]);
  const { id, project, question, handover, description, priority, milestone } = task;
  const text = handover?.how_to_check ?? '';
  const steps = splitSteps(text);
  // Nothing of a new hand-over is checked yet, also when its steps are the same.
  const submission = handover?.review.submission;
  const [kept, setKept] = useState<{ of: number | undefined; places: number[] }>({
    of: submission,
    places: [],
  });
  const ticked = new Set(kept.of === submission ? kept.places : []);
  const place = waiting.indexOf(task);
  const onDone = (): void => {
    leave(`/waiting/${id}`, '/');
  };
  return (
    <section className="entry-open" aria-label={id}>
      <ProjectWay project={project} here={id} above={{ name: 'Inbox', href: '/' }}>
        <span className="marks">
          <PriorityMark priority={priority} />
          <DueMark task={task} />
          {milestone !== null && <span>{milestone.name}</span>}
        </span>
        {place !== -1 && (
          <span className="muted">
            {place + 1} of {waiting.length}
          </span>
        )}
      </ProjectWay>
      <TaskHead task={task} level="h2" headingRef={headingRef} />
      <div className="stack">
        {question === null ? (
          <>
            <Ending task={task} />
            <Evidence task={task}>
              {handover !== null && (
                <section>
                  <h3>How to check</h3>
                  <StepList
                    steps={steps}
                    ticked={ticked}
                    onTick={(at) => {
                      setKept({
                        of: submission,
                        places: ticked.has(at)
                          ? [...ticked].filter((one) => one !== at)
                          : [...ticked, at],
                      });
                    }}
                  />
                </section>
              )}
              <NotTested text={handover?.not_tested ?? null} />
            </Evidence>
          </>
        ) : (
          <>
            <QuestionPart task={id} question={question} hasKeys onDone={onDone} />
            <Evidence task={{ ...task, handover: null }}>{null}</Evidence>
          </>
        )}
        {description !== '' && (
          <details open={question !== null}>
            <summary>Description</summary>
            <Markdown text={description} />
          </details>
        )}
        <details>
          <summary>
            Activity <span className="muted">{task.activity.length}</span>
          </summary>
          <ActivityList task={task} />
        </details>
      </div>
      <div className="actions">
        {question !== null && <SendAnswer task={id} question={question.number} />}
        <TaskActions task={task} onDone={onDone} items={[]} shortcuts={SHORTCUTS}>
          <Link href={`/tasks/${id}`} className="button quiet">
            Open task
          </Link>
        </TaskActions>
        {steps.all.length > 0 && question === null && (
          <span className="muted" role="status">
            {ticked.size} of {steps.all.length} checked
          </span>
        )}
      </div>
    </section>
  );
}

function Connect(): JSX.Element {
  return (
    <section>
      <h2>At work</h2>
      <Link href="/settings" className="button">
        Connect an agent
      </Link>
    </section>
  );
}

function Clear({ data, headingRef }: { data: Home; headingRef?: Heading }): JSX.Element {
  return (
    <section className="clear">
      <h2 className="title" ref={headingRef} tabIndex={-1}>
        Nothing waits for you
      </h2>
      <Week days={data.week} />
      {data.working.length > 0 && (
        <section>
          <h2>At work</h2>
          <Claims tasks={data.working} level="h3" />
        </section>
      )}
    </section>
  );
}

/** J and K go to the next entry and to the one before. */
function useSteps({ waiting, task }: Inbox): void {
  const [, navigate] = useLocation();
  const place = waiting.findIndex(({ id }) => id === task?.id);
  const next = waiting[place + 1]?.id;
  const before = waiting[place - 1]?.id;
  const go = (id: string): void => {
    // The entry takes the focus, and not a link of the list.
    if (document.activeElement instanceof HTMLElement) {
      document.activeElement.blur();
    }
    navigate(`/waiting/${id}`);
  };
  useSingleKey(
    'j',
    next === undefined
      ? undefined
      : () => {
          go(next);
        },
  );
  useSingleKey(
    'k',
    before === undefined
      ? undefined
      : () => {
          go(before);
        },
  );
}

export function HomePage(): JSX.Element {
  const inbox = use(InboxContext);
  const { data, error, waiting, task } = inbox;
  const isNarrow = useIsNarrow();
  const { headingRef, onFocus } = useKeptFocus();
  useSteps(inbox);
  const hasList = !isNarrow || task === undefined;
  const isClear = data !== undefined && waiting.length === 0 && task === undefined;
  const title = (
    <header>
      <h1 ref={isNarrow ? headingRef : undefined} tabIndex={-1}>
        Inbox
      </h1>
      {waiting.length > 0 && <span className="muted">{waiting.length}</span>}
    </header>
  );
  if (isClear) {
    return (
      <div className="inbox is-clear" onFocus={onFocus}>
        <title>Inbox · Docket</title>
        {title}
        {data.has_tasks ? (
          <>
            <Clear data={data} {...(!isNarrow && { headingRef })} />
            {data.counts.keys === 0 && <Connect />}
          </>
        ) : (
          <First home={data} {...(!isNarrow && { headingRef })} />
        )}
        <ByAgents data={data} current={undefined} />
      </div>
    );
  }
  return (
    <div className="inbox" onFocus={onFocus}>
      <title>Inbox · Docket</title>
      {hasList ? (
        <div className="queue">
          {title}
          <Waiting inbox={inbox} />
          {data !== undefined && data.working.length > 0 && <AtWork tasks={data.working} />}
          {data?.counts.keys === 0 && <Connect />}
          {data !== undefined && <ByAgents data={data} current={task?.id} />}
        </div>
      ) : (
        <h1 className="hidden-text">Inbox</h1>
      )}
      {data === undefined ? (
        <Pending error={error} />
      ) : (
        task !== undefined && (
          <Entry key={task.id} inbox={inbox} task={task} headingRef={headingRef} />
        )
      )}
    </div>
  );
}
