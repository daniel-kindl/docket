// What waits for the owner. The sidebar has it on each page, and on the phone the Inbox has it.
import { useQuery } from '@tanstack/react-query';
import { createContext, useState, type JSX } from 'react';
import { Link, useLocation } from 'wouter';
import type { Home, Task } from '../shared/schemas.ts';
import { queries } from './api.ts';
import { formatMinutes } from './format.ts';

export interface Inbox {
  data: Home | undefined;
  error: Error | null;
  /** The entry that the Inbox shows. */
  task: Task | undefined;
  /** Whether the address names this entry. */
  isOpened: boolean;
}

export const InboxContext = createContext<Inbox>({
  data: undefined,
  error: null,
  task: undefined,
  isOpened: false,
});

const isInbox = (path: string): boolean => path === '/' || path.startsWith('/waiting/');

export function useInbox(): Inbox {
  const [path] = useLocation();
  const { data, error } = useQuery(queries.home);
  const [shown, setShown] = useState<string>();
  const waiting = [...(data?.questions ?? []), ...(data?.done ?? [])];
  const found = [
    ...waiting,
    ...(data?.cancelled ?? []),
    ...(data?.reopened ?? []),
    ...(data?.completed ?? []),
  ].find(({ id }) => path === `/waiting/${encodeURIComponent(id)}`);
  // A new question comes first, but it must not replace what the owner reads or writes.
  const task = isInbox(path)
    ? (found ?? waiting.find(({ id }) => id === shown) ?? waiting[0])
    : undefined;
  if (task?.id !== shown) {
    setShown(task?.id);
  }
  return { data, error, task, isOpened: found !== undefined };
}

function Queue({
  name,
  kind,
  tasks,
  current,
}: {
  name: string;
  kind: string;
  tasks: Task[];
  current: string | undefined;
}): JSX.Element | null {
  return tasks.length === 0 ? null : (
    <ul className="waiting-list" aria-label={name}>
      {tasks.map(({ id, title }) => (
        <li key={id}>
          <Link href={`/waiting/${id}`} aria-current={id === current ? 'true' : undefined}>
            <span className="strong">{title}</span>
            <span>{kind}</span>
          </Link>
        </li>
      ))}
    </ul>
  );
}

/** The questions and the Done tasks, and the timer that runs. */
export function Waiting({
  inbox: { data, task },
  hasCurrent,
}: {
  inbox: Inbox;
  /** Without it, the entry on the page is not in the list. */
  hasCurrent: boolean;
}): JSX.Element | null {
  if (data === undefined) {
    return null;
  }
  const inList = (tasks: Task[]): Task[] =>
    hasCurrent ? tasks : tasks.filter(({ id }) => id !== task?.id);
  const questions = inList(data.questions);
  const done = inList(data.done);
  const { timer } = data;
  return (
    <>
      {questions.length + done.length > 0 && (
        <section className="waiting">
          <h2>Waiting for you</h2>
          <Queue name="Questions" kind="Question" tasks={questions} current={task?.id} />
          <Queue name="Done" kind="Done" tasks={done} current={task?.id} />
        </section>
      )}
      {timer !== null && (
        <Link href={`/tasks/${timer.task}`} className="running">
          <span>
            Timer <span className="unbroken">{timer.task}</span> {formatMinutes(timer.minutes)}
          </span>
        </Link>
      )}
    </>
  );
}
