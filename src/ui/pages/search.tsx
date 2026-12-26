// The search of all tasks (SPEC.md, R-043). The address keeps the query, and the server searches.
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useEffect, useRef, useState, type JSX } from 'react';
import { useLocation, useSearch } from 'wouter';
import { client, queries, sortIn } from '../api.ts';
import { FIRST_TASKS, Pending } from '../parts.tsx';
import { TaskResults } from '../results.tsx';

/** A search starts after this pause in the typing. */
const PAUSE = 200;

/** The query first, then the sort, which stays while the owner types. */
function pathOf(query: string, search: string): string {
  const params = new URLSearchParams({
    ...(query.trim() === '' ? {} : { q: query }),
    ...sortIn(search),
  }).toString();
  return params === '' ? '/search' : `/search?${params}`;
}

function Results({ query }: { query: string }): JSX.Element | null {
  const [more, setMore] = useState({ query, limit: FIRST_TASKS });
  const limit = more.query === query ? more.limit : FIRST_TASKS;
  const sort = sortIn(useSearch());
  const { data, error } = useQuery({
    ...queries.find(query, limit, sort),
    enabled: query !== '',
    // The list of the text before stays until the new one is there.
    placeholderData: keepPreviousData,
  });
  if (query === '') {
    return null;
  }
  return (
    <>
      {(data === undefined || error !== null) && <Pending error={error} />}
      {data !== undefined && (
        <TaskResults
          tasks={data.tasks}
          total={data.total}
          limit={limit}
          sort={data.sort}
          onMore={(next) => {
            setMore({ query, limit: next });
          }}
        />
      )}
    </>
  );
}

export function SearchPage(): JSX.Element {
  const [, navigate] = useLocation();
  const search = useSearch();
  const query = new URLSearchParams(search).get('q') ?? '';
  const [text, setText] = useState(query);
  const [written, setWritten] = useState(query);
  // Another link or the history changed the address.
  if (written !== query) {
    setWritten(query);
    setText(query);
  }
  const fieldRef = useRef<HTMLInputElement>(null);
  /** What the field has now, and nothing when the page is gone. */
  const latestRef = useRef<string | null>(text);
  // Not autoFocus: a dialog that closes with the same click would take the focus back.
  useEffect(() => {
    fieldRef.current?.focus();
  }, []);
  useEffect(() => {
    latestRef.current = text;
    return () => {
      latestRef.current = null;
    };
  }, [text]);
  useEffect(() => {
    if (text === query) {
      return undefined;
    }
    const timer = window.setTimeout(() => {
      const path = pathOf(text, search);
      setWritten(new URLSearchParams(path.split('?')[1]).get('q') ?? '');
      navigate(path, { replace: true });
    }, PAUSE);
    return () => {
      window.clearTimeout(timer);
    };
  }, [text, query, search, navigate]);

  /** Opens the task that the text names by its ID, without a wait for the pause. */
  const open = async (): Promise<void> => {
    if (text.trim() === '') {
      return;
    }
    // A refusal shows in the list, which asks for the same text.
    const found = await client.query(queries.find(text.trim(), 1)).catch(() => null);
    if (latestRef.current === text && found !== null && found.opens !== null) {
      navigate(pathOf(text, search), { replace: true });
      navigate(`/tasks/${found.opens}`);
    }
  };

  return (
    <>
      <title>Search · Docket</title>
      <header className="top">
        <h1>Search</h1>
      </header>
      <form
        className="search"
        role="search"
        onSubmit={(event) => {
          event.preventDefault();
          void open();
        }}
      >
        <input
          ref={fieldRef}
          id="search"
          type="search"
          aria-label="Search"
          autoComplete="off"
          maxLength={200}
          value={text}
          onChange={(event) => {
            setText(event.target.value);
          }}
        />
      </form>
      <Results query={query.trim()} />
    </>
  );
}
