// While the helper installs a new version, there is no other page (SPEC.md, R-077).
import { useQuery } from '@tanstack/react-query';
import { useEffect, useState, type JSX } from 'react';
import { queries } from './api.ts';

export function Updating(): JSX.Element {
  const { data } = useQuery(queries.home);
  const running = data?.update.running ?? null;
  const [version, setVersion] = useState(running);
  if (running !== null && running !== version) {
    setVersion(running);
  }
  const isOver = data !== undefined && running === null;
  useEffect(() => {
    // The new version has pages of its own.
    if (isOver) {
      location.reload();
    }
  }, [isOver]);
  return (
    <main className="updating">
      <title>Updating · Docket</title>
      <h1>Updating to {version}</h1>
      <div role="progressbar" aria-label="Update" />
    </main>
  );
}
