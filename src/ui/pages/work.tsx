// Who works now, and what an agent can start next (SPEC.md, R-079).
import { useQuery } from '@tanstack/react-query';
import type { JSX } from 'react';
import { Link } from 'wouter';
import type { Home } from '../../shared/schemas.ts';
import { queries } from '../api.ts';
import { Claims } from '../claims.tsx';
import { actorName, formatDay, formatMinutes } from '../format.ts';
import { useKeptFocus } from '../kept-focus.ts';
import { Pending, PriorityMark } from '../parts.tsx';

function toHeadline({ claims: { total, stale }, working: [first] }: Home): string {
  if (stale === 0) {
    return total === 0 ? 'No agent works now' : `${total} at work`;
  }
  const holder = first?.holder ?? null;
  return stale > 1 || holder === null
    ? `${stale} agents are silent`
    : `${actorName(holder)} is silent for ${formatMinutes(first?.silent ?? 0)}`;
}

function Next(): JSX.Element | null {
  const { data } = useQuery(queries.startable);
  return data === undefined || data.tasks.length === 0 ? null : (
    <section>
      <h2>Next in Ready</h2>
      <ol className="next" aria-label="Next in Ready">
        {data.tasks.map(({ id, title, priority, due, project_name }) => (
          <li key={id}>
            <Link href={`/tasks/${id}`}>
              <span className="strong">{title}</span>
              <span className="marks">
                {due !== null && <span>Due {formatDay(due)}</span>}
                {priority !== 'normal' && <PriorityMark priority={priority} />}
                <span>{project_name}</span>
              </span>
            </Link>
          </li>
        ))}
      </ol>
    </section>
  );
}

export function WorkPage(): JSX.Element {
  const { data, error } = useQuery(queries.home);
  const { headingRef, onFocus } = useKeptFocus();
  return (
    <div className="work-page" onFocus={onFocus}>
      <title>At work · Docket</title>
      {data === undefined ? (
        <Pending error={error} />
      ) : (
        <>
          <h1 className="title" ref={headingRef} tabIndex={-1}>
            {toHeadline(data)}
          </h1>
          <div className="columns">
            <Claims tasks={data.working} level="h2" />
            <Next />
          </div>
        </>
      )}
    </div>
  );
}
