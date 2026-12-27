import { useMutation, useQuery } from '@tanstack/react-query';
import { useEffect, useRef, useState, type JSX } from 'react';
import { Link, useLocation } from 'wouter';
import type { Actor, BackupState, Home, Task } from '../../shared/schemas.ts';
import { leave, queries, send } from '../api.ts';
import { actorName, formatDay, formatMinutes, GITHUB_PROBLEMS } from '../format.ts';
import { Icon } from '../icons.tsx';
import { useIsPhone } from '../nav.tsx';
import {
  ActorIcon,
  ActorLabel,
  AnswerDialog,
  Findings,
  Images,
  Inline,
  Markdown,
  Pending,
  PlainText,
  PriorityMark,
  Progress,
  Proof,
  PullRequests,
  QuestionFacts,
  Reason,
  splitQuestion,
  TaskActions,
  TextChange,
  Time,
} from '../parts.tsx';

/** The questions or the Done tasks. Each entry shows what the owner must know to choose one. */
function Queue({
  name,
  tasks,
  selected,
}: {
  name: string;
  tasks: Task[];
  selected: string | undefined;
}): JSX.Element | null {
  const [, navigate] = useLocation();
  return tasks.length === 0 ? null : (
    <ul aria-label={name}>
      {tasks.map((task) => (
        <li key={task.id}>
          <button
            type="button"
            className="item waits"
            aria-current={task.id === selected}
            onClick={() => {
              navigate(`/waiting/${task.id}`);
            }}
          >
            <span className={task.question === null ? 'kind' : 'kind asked'}>
              <Icon name={task.question === null ? 'check' : 'question'} />
            </span>
            <span className="gist">
              <span className="meta">
                <span className="dot" data-color={task.project.color} />
                <span>{task.id}</span>
                {task.priority === 'urgent' && <PriorityMark priority={task.priority} />}
                <span className="end">{formatMinutes(task.minutes)}</span>
              </span>
              <span className="strong">{task.title}</span>
              <PlainText text={task.question?.text ?? task.handover?.summary ?? ''} />
            </span>
          </button>
        </li>
      ))}
    </ul>
  );
}

function ReopenButton({ id }: { id: string }): JSX.Element {
  const { mutate, isPending, error } = useMutation({
    mutationFn: async () => send('POST', `/api/tasks/${id}/reopen`),
  });
  return (
    <>
      <button
        type="button"
        className="button"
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
function ByAgents({
  data,
  selected,
}: {
  data: Home;
  selected: string | undefined;
}): JSX.Element | null {
  const [, navigate] = useLocation();
  if (ENDINGS.every(({ list }) => data[list].length === 0)) {
    return null;
  }
  return (
    <section>
      <h2 className="group">By agents this week</h2>
      {ENDINGS.filter(({ list }) => data[list].length > 0).map(({ name, list, of }) => (
        <ul key={list} aria-label={`${name} by agents`}>
          {data[list].map((task) => {
            const ending = of(task);
            return (
              <li key={task.id} className="ending">
                <button
                  type="button"
                  className="item"
                  aria-current={task.id === selected}
                  onClick={() => {
                    navigate(`/waiting/${task.id}`);
                  }}
                >
                  {ending !== null && <ActorIcon actor={ending.by} />}
                  <span className="gist">
                    <span className="strong">
                      {name} {task.id}
                    </span>
                    <span>{task.title}</span>
                    <PlainText text={ending?.reason ?? ''} />
                  </span>
                </button>
                {task.actions.includes('reopen') && <ReopenButton id={task.id} />}
              </li>
            );
          })}
        </ul>
      ))}
    </section>
  );
}

function AtWork({ tasks }: { tasks: Task[] }): JSX.Element {
  return (
    <section>
      <h2 className="group">At work</h2>
      <ul aria-label="At work">
        {tasks.map((task) => (
          <li key={task.id}>
            <Link href={`/tasks/${task.id}`} className="item gist">
              <span className="meta">
                {task.holder !== null && (
                  <>
                    <ActorIcon actor={task.holder} />
                    <span className="cut">{actorName(task.holder)}</span>
                  </>
                )}
                <span>{task.status.name}</span>
                <span>{formatMinutes(task.minutes)}</span>
                {task.stale && <span className="danger">Stale</span>}
              </span>
              <span className="strong">{task.title}</span>
              <Progress steps={task.steps} />
              <PlainText text={task.notes[0]?.text ?? ''} />
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** Why an entry is in the list of what agents did. */
function Ending({ task }: { task: Task }): JSX.Element {
  return (
    <>
      {task.cancellation !== null && <Reason label="Cancelled" value={task.cancellation} />}
      {task.reopening !== null && <Reason label="Reopened" value={task.reopening} />}
      {task.completion !== null && <CompletedBy {...task.completion} />}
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

/** A long question is still the headline, but it must stay easy to read. */
function headlineSize({ length }: string): string {
  return length > 300 ? 'long' : length > 120 ? '' : 'asked';
}

function Decision({ task, isOpened }: { task: Task; isOpened: boolean }): JSX.Element {
  const headingRef = useRef<HTMLHeadingElement>(null);
  /** The answer that the owner writes. It starts with the suggested one that they selected. */
  const [answer, setAnswer] = useState<string>();
  useEffect(() => {
    // On the phone, the list is gone now, and the focus must not stay on it.
    if (isOpened && matchMedia('(max-width: 800px)').matches) {
      headingRef.current?.focus();
    }
  }, [isOpened, task.id]);
  const { question, project } = task;
  const { headline, rest, definitions } = splitQuestion(question?.text ?? '');
  const onDone = (): void => {
    leave(`/waiting/${task.id}`, '/');
  };
  return (
    <section className="decision" aria-label={task.id}>
      <div className="content">
        <Link href="/" className="back">
          <Icon name="back" />
          Back
        </Link>
        <div>
          <div className="meta">
            <span className="dot" data-color={project.color} />
            <span>{project.name}</span>
            <span>{task.id}</span>
            {headline !== '' && <span>{task.title}</span>}
            {task.due !== null && <span>Due {formatDay(task.due)}</span>}
          </div>
          {headline === '' ? (
            <h2 className={`title ${task.priority}`} ref={headingRef} tabIndex={-1}>
              {task.title}
            </h2>
          ) : (
            <h2 className={`title ${headlineSize(headline)}`} ref={headingRef} tabIndex={-1}>
              <Inline text={headline} definitions={definitions} />
            </h2>
          )}
          <TextChange task={task} />
        </div>
        <Ending task={task} />
        {question === null ? (
          <Proof task={task}>
            <Images images={task.images} />
          </Proof>
        ) : (
          <>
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
                      setAnswer(option);
                    }}
                  >
                    {option}
                  </button>
                ))}
              </div>
            )}
          </>
        )}
        {(question !== null || task.handover === null) && <Images images={task.images} />}
        <PullRequests pulls={task.pull_requests} />
        {task.description !== '' &&
          (question === null ? (
            <details>
              <summary>Description</summary>
              <Markdown text={task.description} />
            </details>
          ) : (
            <section>
              <h3>Task</h3>
              <Markdown text={task.description} />
            </section>
          ))}
      </div>
      <div className="bar">
        {question !== null && (
          <>
            <button
              type="button"
              className={question.options.length === 0 ? 'button main' : 'button'}
              onClick={() => {
                setAnswer('');
              }}
            >
              Write an answer
            </button>
            <AnswerDialog
              key={question.number}
              task={task.id}
              question={question}
              answer={answer}
              onClose={() => {
                setAnswer(undefined);
              }}
              onDone={onDone}
            />
          </>
        )}
        <TaskActions task={task} onDone={onDone} withMenu />
      </div>
    </section>
  );
}

function BackupStatus({ backup }: { backup: BackupState | null }): JSX.Element {
  const time = backup === null || backup.at === null ? null : <Time at={backup.at} />;
  return (
    <span
      role="status"
      aria-label="Backup"
      className={backup?.failed === true ? 'danger' : 'muted'}
    >
      {backup === null ? (
        'No backup'
      ) : backup.failed ? (
        <>Backup failed{time !== null && <>. Last {time}</>}</>
      ) : (
        time !== null && <>Backup {time}</>
      )}
    </span>
  );
}

/** The timer, and what works for the owner in the background. */
function State({ data: { timer, github, backup } }: { data: Home }): JSX.Element {
  return (
    <div className="background">
      {timer !== null && (
        <Link href={`/tasks/${timer.task}`}>
          Timer {timer.task} {formatMinutes(timer.minutes)}
        </Link>
      )}
      {github !== null && (
        <span
          role="status"
          aria-label="GitHub"
          className={github === 'missing' ? 'muted' : 'danger'}
        >
          {GITHUB_PROBLEMS[github]}
        </span>
      )}
      <BackupStatus backup={backup} />
    </div>
  );
}

export function HomePage({ opened }: { opened?: string }): JSX.Element {
  const { data, error } = useQuery(queries.home);
  const isPhone = useIsPhone();
  const [shown, setShown] = useState<string>();
  const waiting = [...(data?.questions ?? []), ...(data?.done ?? [])];
  const found = [
    ...waiting,
    ...(data?.cancelled ?? []),
    ...(data?.reopened ?? []),
    ...(data?.completed ?? []),
  ].find((task) => task.id === opened);
  // A new question comes first, but it must not replace what the owner reads or writes.
  const task = found ?? waiting.find((entry) => entry.id === shown) ?? waiting[0];
  if (task !== undefined && task.id !== shown) {
    setShown(task.id);
  }
  // On the phone, no entry is open while the list is on the page.
  const selected = isPhone ? undefined : task?.id;
  return (
    <div className={found === undefined ? 'split' : 'split opened'}>
      <title>Inbox · Docket</title>
      <header className="top">
        <h1>Inbox</h1>
      </header>
      {data === undefined ? (
        <Pending error={error} />
      ) : (
        <>
          {task === undefined && (
            <div className="decision clear">
              <h2 className="title">Inbox is clear</h2>
              <Link href="/board" className="button main">
                Open the board
              </Link>
            </div>
          )}
          <div className="queue">
            <Queue name="Questions" tasks={data.questions} selected={selected} />
            <Queue name="Done" tasks={data.done} selected={selected} />
            <ByAgents data={data} selected={selected} />
          </div>
          {task !== undefined && (
            <Decision key={task.id} task={task} isOpened={found !== undefined} />
          )}
          <aside className="side" aria-label="State">
            {data.working.length > 0 && <AtWork tasks={data.working} />}
            <State data={data} />
          </aside>
        </>
      )}
    </div>
  );
}
