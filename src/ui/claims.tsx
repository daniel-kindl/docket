// Who works now: on the page "At work", and in the Inbox when nothing waits (SPEC.md, R-079).
import { useMutation } from '@tanstack/react-query';
import type { JSX } from 'react';
import { Link } from 'wouter';
import type { Task } from '../shared/schemas.ts';
import { send } from './api.ts';
import { CATEGORY_NAMES, formatClock, formatMinutes } from './format.ts';
import { ActorLabel, PlainText, PriorityMark } from './parts.tsx';

const STEPS = 3;
/** The one below the heading that the list has on its page. */
type Level = 'h2' | 'h3';

function Trail({ activity }: { activity: Task['activity'] }): JSX.Element {
  return (
    <ol className="trail" aria-label="Last steps">
      {activity.slice(0, STEPS).map(({ number, at, text, details }) => (
        <li key={number}>
          <span className="muted">{formatClock(Date.parse(at))}</span>
          <PlainText text={details[0] ?? text} />
        </li>
      ))}
    </ol>
  );
}

/** Another agent can start the task then. */
function Release({ task, claim }: { task: string; claim: number | undefined }): JSX.Element {
  const { mutate, isPending, error } = useMutation({
    mutationFn: async () => send('POST', `/api/tasks/${task}/free`, { claim }),
  });
  return (
    <div className="actions">
      <button
        type="button"
        className="button"
        disabled={isPending}
        onClick={() => {
          mutate();
        }}
      >
        Move to Ready
      </button>
      {error !== null && (
        <span className="danger" role="alert">
          {error.message}
        </span>
      )}
    </div>
  );
}

function Claim({ task, level: Heading }: { task: Task; level: Level }): JSX.Element {
  const { id, title, holder, project, priority, stale, silent, notes, checked } = task;
  const { status, minutes, activity } = task;
  const note = notes[0]?.text;
  return (
    <li className={stale ? 'claim stale' : 'claim'}>
      <div>
        <Heading>
          <Link href={`/tasks/${id}`}>{title}</Link>
        </Heading>
        <div className="meta">
          {holder !== null && <ActorLabel actor={holder} />}
          <span>{project.name}</span>
          <span>{id}</span>
          {priority !== 'normal' && <PriorityMark priority={priority} />}
        </div>
        {note !== undefined && <PlainText text={note} />}
        {stale && <Release task={id} claim={holder?.claim} />}
      </div>
      <Trail activity={activity} />
      <div className="sign">
        {silent !== null && (
          <div className={stale ? 'danger' : ''}>
            {stale ? `Stale. Silent for ${formatMinutes(silent)}` : `${formatMinutes(silent)} ago`}
          </div>
        )}
        <div>
          {status.name === CATEGORY_NAMES.review ? 'In review' : status.name} for{' '}
          {formatMinutes(minutes)}
        </div>
        {checked.total > 0 && (
          <>
            <progress value={checked.done} max={checked.total} aria-label="Checklist" />
            <div>
              {checked.done} of {checked.total}
            </div>
          </>
        )}
      </div>
    </li>
  );
}

export function Claims({ tasks, level }: { tasks: Task[]; level: Level }): JSX.Element {
  return (
    <ul className="claims" aria-label="At work">
      {tasks.map((task) => (
        <Claim key={task.id} task={task} level={level} />
      ))}
    </ul>
  );
}
