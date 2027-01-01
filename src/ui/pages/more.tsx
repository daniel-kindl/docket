// What the bar of the phone has no room for.
import { useQuery } from '@tanstack/react-query';
import type { JSX } from 'react';
import { Link } from 'wouter';
import { queries } from '../api.ts';
import { SettingsMarks, settingsPath } from '../nav.tsx';
import { Pending } from '../parts.tsx';
import { Projects } from '../places.tsx';

export function MorePage(): JSX.Element {
  const { data: home } = useQuery(queries.home);
  const { data, error } = useQuery(queries.projects);
  return (
    <div className="more-page">
      <title>More · Docket</title>
      <h1>More</h1>
      <section>
        <Link href="/search">Search</Link>
        <Link href="/plan">Roadmap</Link>
        <Link href="/time">Time</Link>
        <Link href={settingsPath(home)}>
          Settings
          <SettingsMarks home={home} />
        </Link>
        <Link href="/about">About</Link>
      </section>
      {data === undefined && <Pending error={error} />}
      <Projects />
    </div>
  );
}
