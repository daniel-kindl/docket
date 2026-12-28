// What the bar of the phone has no room for.
import { useQuery } from '@tanstack/react-query';
import type { JSX } from 'react';
import { Link } from 'wouter';
import { queries } from '../api.ts';
import { ConnectionProblem, settingsPath } from '../nav.tsx';
import { Pending } from '../parts.tsx';
import { Views } from '../project-menu.tsx';

export function MorePage(): JSX.Element {
  const { data: home } = useQuery(queries.home);
  const { data, error } = useQuery(queries.projects);
  const hasProblem = home?.has_problem === true;
  return (
    <div className="places more-page">
      <title>More · Docket</title>
      <h1>More</h1>
      <div>
        <Link href="/search">Search</Link>
        <Link href="/projects">Projects</Link>
        <Link href={settingsPath(hasProblem)}>
          Settings
          {hasProblem && <ConnectionProblem />}
        </Link>
      </div>
      {data === undefined ? <Pending error={error} /> : <Views views={data.views} />}
    </div>
  );
}
