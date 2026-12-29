// What waits for the owner. The Inbox has it, and the sidebar has the number.
import { useQuery } from '@tanstack/react-query';
import { createContext, useState, type JSX } from 'react';
import { Link, useLocation } from 'wouter';
import type { Home, Task } from '../shared/schemas.ts';
import { queries } from './api.ts';
import { Headline } from './decision.tsx';
import { formatDay, formatMinutes } from './format.ts';
import { useIsNarrow } from './media.ts';
import { ActorIcon, PriorityMark } from './parts.tsx';

export interface Inbox {
  data: Home | undefined;
  error: Error | null;
  /** The questions and the Done tasks, in the order of the server. */
  waiting: Task[];
  /** The entry that the Inbox shows. */
  task: Task | undefined;
  /** Whether the address names this entry. */
  isOpened: boolean;
}

export const InboxContext = createContext<Inbox>({
  data: undefined,
  error: null,
  waiting: [],
  task: undefined,
  isOpened: false,
});

const isInbox = (path: string): boolean => path === '/' || path.startsWith('/waiting/');

export function useInbox(): Inbox {
  const [path] = useLocation();
  const isNarrow = useIsNarrow();
  const { data, error } = useQuery(queries.home);
  const [shown, setShown] = useState<string>();
  const both = new Map(
    [...(data?.questions ?? []), ...(data?.done ?? [])].map((task) => [task.id, task]),
  );
  const waiting = (data?.order ?? []).flatMap((id) => both.get(id) ?? []);
  const found = [
    ...waiting,
    ...(data?.cancelled ?? []),
    ...(data?.reopened ?? []),
    ...(data?.completed ?? []),
  ].find(({ id }) => path === `/waiting/${encodeURIComponent(id)}`);
  // A new entry can come first, but it must not replace what the owner reads or writes. A narrow
  // page has the list first, and then the entry in its place.
  const beside = isNarrow ? undefined : (waiting.find(({ id }) => id === shown) ?? waiting[0]);
  const task = isInbox(path) ? (found ?? beside) : undefined;
  if (task?.id !== shown) {
    setShown(task?.id);
  }
  return { data, error, waiting, task, isOpened: found !== undefined };
}

function Entry({ task, isCurrent }: { task: Task; isCurrent: boolean }): JSX.Element {
  const { id, project, question, handover, priority, due, minutes } = task;
  const by = question?.by ?? handover?.by;
  return (
    <li>
      <Link href={`/waiting/${id}`} aria-current={isCurrent ? 'true' : undefined}>
        {by === undefined ? <span /> : <ActorIcon actor={by} />}
        <span className="strong">
          <Headline task={task} />
        </span>
        <span className="muted">{formatMinutes(minutes)}</span>
        <span className="marks">
          <span>{question === null ? 'Done' : 'Question'}</span>
          <span>{project.name}</span>
          {priority !== 'normal' && <PriorityMark priority={priority} />}
          {due !== null && <span>Due {formatDay(due)}</span>}
        </span>
      </Link>
    </li>
  );
}

/** The questions and the Done tasks. */
export function Waiting({ inbox: { waiting, task } }: { inbox: Inbox }): JSX.Element | null {
  return waiting.length === 0 ? null : (
    <ul className="waiting-list" aria-label="Waiting for you">
      {waiting.map((one) => (
        <Entry key={one.id} task={one} isCurrent={one.id === task?.id} />
      ))}
    </ul>
  );
}
