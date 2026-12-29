// The timer that runs, on each page (SPEC.md, R-085).
import { useMutation } from '@tanstack/react-query';
import type { JSX } from 'react';
import { Link } from 'wouter';
import type { Home } from '../shared/schemas.ts';
import { send } from './api.ts';
import { formatMinutes } from './format.ts';

export function Running({
  timer: { task, minutes },
}: {
  timer: NonNullable<Home['timer']>;
}): JSX.Element {
  const { mutate, isPending, error } = useMutation({
    mutationFn: async () => send('POST', `/api/tasks/${task}/stop-timer`),
  });
  return (
    <div className="running" role="group" aria-label="Timer">
      <span className="sun-dot" />
      <Link href={`/tasks/${task}`} className="cut">
        {task}
      </Link>
      <span className="muted">{formatMinutes(minutes)}</span>
      <button
        type="button"
        className="button"
        aria-label={`Stop the timer of ${task}`}
        disabled={isPending}
        onClick={() => {
          mutate();
        }}
      >
        Stop
      </button>
      {error !== null && (
        <span className="danger" role="alert">
          {error.message}
        </span>
      )}
    </div>
  );
}
