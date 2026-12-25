import { useQuery } from '@tanstack/react-query';
import { useEffect, useRef, type JSX } from 'react';
import { Link, useLocation } from 'wouter';
import type { Task, TaskRow } from '../../shared/schemas.ts';
import { queries } from '../api.ts';
import { CATEGORY_NAMES, formatMinutes } from '../format.ts';
import { ActorIcon, Markdown, Pending, Proof, TaskActions } from '../parts.tsx';

function Queue({ tasks, selected }: { tasks: Task[]; selected: string }): JSX.Element {
  const [, navigate] = useLocation();
  return (
    <>
      <h2 className="group" id="done">
        Done <span className="muted">{tasks.length}</span>
      </h2>
      <ul aria-label="Done">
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
    </>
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
        </div>
        <Proof task={task} />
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

export function HomePage({ opened }: { opened?: string }): JSX.Element {
  const { data, error } = useQuery(queries.home);
  const found = data?.done.find((task) => task.id === opened);
  const task = found ?? data?.done[0];
  return (
    <>
      <title>Waiting for you · Docket</title>
      <header className="top">
        <h1>Waiting for you</h1>
      </header>
      {data === undefined ? (
        <Pending error={error} />
      ) : (
        <div className={`split ${found === undefined ? '' : 'opened'}`}>
          <div className="queue">
            {task === undefined ? (
              <div className="empty">
                <h2>Nothing waits for you</h2>
                <Link href="/projects" className="button">
                  Open a project
                </Link>
              </div>
            ) : (
              <Queue tasks={data.done} selected={task.id} />
            )}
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
