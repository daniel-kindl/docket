import { useQuery } from '@tanstack/react-query';
import { useEffect, useRef, useState, type JSX } from 'react';
import { Link, useLocation } from 'wouter';
import type { BackupState, Task, TaskRow } from '../../shared/schemas.ts';
import { queries } from '../api.ts';
import { CATEGORY_NAMES, formatMinutes, GITHUB_PROBLEMS } from '../format.ts';
import {
  ActorIcon,
  ActorLabel,
  Ask,
  Images,
  Markdown,
  Pending,
  Proof,
  PullRequests,
  Reason,
  TaskActions,
  TextChange,
  Time,
} from '../parts.tsx';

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
  if (tasks.length === 0) {
    return null;
  }
  return (
    <div>
      <h2 className="group">
        {name} <span className="muted">{tasks.length}</span>
      </h2>
      <ul aria-label={name}>
        {tasks.map((task) => (
          <li key={task.id}>
            <button
              type="button"
              className="item"
              aria-current={task.id === selected}
              onClick={() => {
                navigate(`/waiting/${task.id}`);
              }}
            >
              <span className="line muted">
                <span>{task.id}</span>
                <span>{formatMinutes(task.minutes)}</span>
              </span>
              <span className="strong">{task.title}</span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

function Working({ tasks }: { tasks: TaskRow[] }): JSX.Element {
  return (
    <div className="working">
      <h2 className="group">
        Working now <span className="muted">{tasks.length}</span>
      </h2>
      <ul aria-label="Working now">
        {tasks.map((task) => (
          <li key={task.id}>
            <Link href={`/tasks/${task.id}`} className="item agent-line">
              {task.holder !== null && <ActorIcon actor={task.holder} />}
              <span className="cut">
                <span className="muted">{task.id}</span> {task.title}
              </span>
              {task.stale ? (
                <span className="danger">Stale</span>
              ) : (
                <span className="muted">
                  {CATEGORY_NAMES[task.category]} {formatMinutes(task.minutes)}
                </span>
              )}
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}

function Decision({ task, isOpened }: { task: Task; isOpened: boolean }): JSX.Element {
  const [, navigate] = useLocation();
  const headingRef = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    // On the phone, the list is gone now, and the focus must not stay on it.
    if (isOpened && matchMedia('(max-width: 800px)').matches) {
      headingRef.current?.focus();
    }
  }, [isOpened, task.id]);
  return (
    <section className="decision" aria-label={task.id}>
      <div className="content">
        <Link href="/" className="back">
          Back
        </Link>
        <div>
          <div className="muted">
            {task.id} · {task.project.name}
          </div>
          <h2 className="title" ref={headingRef} tabIndex={-1}>
            {task.title}
          </h2>
          <TextChange task={task} />
        </div>
        {task.cancellation !== null && <Reason label="Cancelled" value={task.cancellation} />}
        {task.reopening !== null && <Reason label="Reopened" value={task.reopening} />}
        {task.completion !== null && (
          <span className="fact muted">
            Completed by <ActorLabel actor={task.completion.by} /> <Time at={task.completion.at} />
          </span>
        )}
        {task.question === null ? (
          <Proof task={task} />
        ) : (
          <Ask
            key={task.question.number}
            task={task}
            question={task.question}
            onDone={() => {
              navigate('/');
            }}
          />
        )}
        <PullRequests pulls={task.pull_requests} />
        <Images images={task.images} />

        {task.description !== '' && (
          <details>
            <summary>Description</summary>
            <Markdown text={task.description} />
          </details>
        )}
      </div>
      <div className="bar">
        <TaskActions
          task={task}
          onDone={() => {
            navigate('/');
          }}
        />
        <Link href={`/tasks/${task.id}`} className="button">
          Open task
        </Link>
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

export function HomePage({ opened }: { opened?: string }): JSX.Element {
  const { data, error } = useQuery(queries.home);
  const [shown, setShown] = useState<string>();
  const problem = data?.github ?? null;
  const timer = data?.timer ?? null;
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
  return (
    <>
      <title>Waiting for you · Docket</title>
      <header className="top">
        <h1>Waiting for you</h1>
        {timer !== null && (
          <Link href={`/tasks/${timer.task}`} aria-label={`Timer ${timer.task}`}>
            Timer {timer.task} {formatMinutes(timer.minutes)}
          </Link>
        )}
        {problem !== null && (
          <span
            role="status"
            aria-label="GitHub"
            className={problem === 'missing' ? 'muted' : 'danger'}
          >
            {GITHUB_PROBLEMS[problem]}
          </span>
        )}
        {data !== undefined && <BackupStatus backup={data.backup} />}
      </header>
      {data === undefined ? (
        <Pending error={error} />
      ) : (
        <div className={`split ${found === undefined ? '' : 'opened'}`}>
          <div className="queue">
            {waiting.length === 0 ? (
              <div className="empty">
                <h2>Nothing waits for you</h2>
                <Link href="/projects" className="button">
                  Open a project
                </Link>
              </div>
            ) : (
              <>
                <Queue name="Questions" tasks={data.questions} selected={task?.id} />
                <Queue name="Done" tasks={data.done} selected={task?.id} />
              </>
            )}
            <Queue name="Cancelled by agents" tasks={data.cancelled} selected={task?.id} />
            <Queue name="Reopened by agents" tasks={data.reopened} selected={task?.id} />
            <Queue name="Completed by agents" tasks={data.completed} selected={task?.id} />
            {data.working.length > 0 && <Working tasks={data.working} />}
          </div>
          {task !== undefined && (
            <Decision key={task.id} task={task} isOpened={found !== undefined} />
          )}
        </div>
      )}
    </>
  );
}
