import { useQuery } from '@tanstack/react-query';
import type { JSX } from 'react';
import { Link } from 'wouter';
import type { Activity, Step } from '../../shared/schemas.ts';
import { queries } from '../api.ts';
import { CATEGORY_NAMES, formatMinutes } from '../format.ts';
import {
  ActorLabel,
  Ask,
  Markdown,
  Pending,
  Proof,
  TaskActions,
  TaskMarks,
  Time,
} from '../parts.tsx';

function Steps({ steps }: { steps: Step[] }): JSX.Element {
  return (
    <ol className="steps" aria-label="Steps">
      {steps.map(({ category, state, by, minutes }) => (
        <li
          key={category}
          className={state}
          aria-label={CATEGORY_NAMES[category]}
          aria-current={state === 'current' ? 'step' : undefined}
        >
          <span className="line">
            <span className="strong">{CATEGORY_NAMES[category]}</span>
            {minutes !== null && <span className="muted">{formatMinutes(minutes)}</span>}
          </span>
          {by !== null && <ActorLabel actor={by} />}
        </li>
      ))}
    </ol>
  );
}

function ActivityList({ entries }: { entries: Activity[] }): JSX.Element {
  return (
    <ul className="activity" aria-label="Activity">
      {entries.map(({ number, by, at, text, details }) => (
        <li key={number}>
          <span className="entry">
            <ActorLabel actor={by} />
            <span className="muted">
              <Time at={at} />
            </span>
          </span>
          <div>{text}</div>
          {details.length > 0 && <div className="detail muted">{details.join('\n')}</div>}
        </li>
      ))}
    </ul>
  );
}

export function TaskPage({ id }: { id: string }): JSX.Element {
  const { data: task, error } = useQuery(queries.task(id));
  if (task === undefined) {
    return <Pending error={error} />;
  }
  return (
    <>
      <title>{`${task.id} ${task.title} · Docket`}</title>
      <header className="top">
        <Link href={`/projects/${task.project.key}`}>{task.project.name}</Link>
        <span className="muted">{task.id}</span>
        <span className="space" />
        <TaskActions task={task} />
      </header>
      <Steps steps={task.steps} />
      <div className="columns">
        <div className="content">
          <div>
            <h1 className="title">{task.title}</h1>
            <TaskMarks task={task} />
          </div>
          {task.question !== null && (
            <section className="stack" aria-label="Question">
              <h2>Question</h2>
              <Ask key={task.question.number} task={task} question={task.question} />
            </section>
          )}
          {task.handover !== null && (
            <section className="stack">
              <h2>Hand-over</h2>
              <Proof task={task} />
            </section>
          )}
          {task.description !== '' && (
            <section>
              <h2>Description</h2>
              <Markdown text={task.description} />
            </section>
          )}
          <span className="fact muted">
            Created by <ActorLabel actor={task.created_by} /> <Time at={task.created_at} />
          </span>
        </div>
        <section className="content">
          <h2>Activity</h2>
          <ActivityList entries={task.activity} />
        </section>
      </div>
    </>
  );
}
