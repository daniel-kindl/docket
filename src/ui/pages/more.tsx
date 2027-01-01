// What the bar of the phone has no room for.
import { useQuery } from '@tanstack/react-query';
import type { JSX } from 'react';
import { Link, useLocation } from 'wouter';
import { queries } from '../api.ts';
import { InboxLink, SettingsMarks, settingsPath, WorkLink } from '../nav.tsx';
import { Pending } from '../parts.tsx';
import { Projects, SavedViews } from '../places.tsx';
import { ViewButton } from '../view-button.tsx';

export function MorePage(): JSX.Element {
  const [, navigate] = useLocation();
  const { data: home } = useQuery(queries.home);
  const { data, error } = useQuery(queries.projects);
  return (
    <div className="more-page">
      <title>More · Docket</title>
      <h1>More</h1>
      <section>
        <Link href="/search">Search</Link>
        <InboxLink data={home} />
        <WorkLink data={home} />
        <Link href="/projects">Projects</Link>
        <Link href="/plan">Roadmap</Link>
        <Link href="/time">Time</Link>
        <Link href={settingsPath(home)}>
          Settings
          <SettingsMarks home={home} />
        </Link>
        <Link href="/about">About</Link>
      </section>
      {data === undefined && <Pending error={error} />}
      <SavedViews>
        <ViewButton
          className="plain"
          onDone={(view) => {
            navigate(`/views/${view}`);
          }}
        />
      </SavedViews>
      <Projects />
    </div>
  );
}
