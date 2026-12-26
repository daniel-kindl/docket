// The search of all tasks (SPEC.md, R-043). The address keeps the query, and the server searches.
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useEffect, useRef, useState, type JSX } from 'react';
import { useLocation, useSearch } from 'wouter';
import { client, queries, sortIn } from '../api.ts';
import { IdeaRows } from '../idea-rows.tsx';
import { MilestoneRows } from '../milestone-rows.tsx';
import { FIRST_TASKS, MOST_TASKS, Pending } from '../parts.tsx';
import { TaskResults } from '../results.tsx';

/** A search starts after this pause in the typing. */
const PAUSE = 200;

const showsArchived = (search: string): boolean =>
  new URLSearchParams(search).get('archived') === 'true';

/** The query first, then the choice of the archived items and the sort, which stay. */
function pathOf(query: string, search: string, isArchived = showsArchived(search)): string {
  const params = new URLSearchParams({
    ...(query.trim() === '' ? {} : { q: query }),
    ...(isArchived ? { archived: 'true' } : {}),
    ...sortIn(search),
  }).toString();
  return params === '' ? '/search' : `/search?${params}`;
}

function Results({ query }: { query: string }): JSX.Element | null {
  const [more, setMore] = useState({ query, limit: FIRST_TASKS });
  const limit = more.query === query ? more.limit : FIRST_TASKS;
  const search = useSearch();
  const sort = sortIn(search);
  const { data, error } = useQuery({
    ...queries.find(query, limit, sort, showsArchived(search)),
    enabled: query !== '',
    // The list of the text before stays until the new one is there.
    placeholderData: keepPreviousData,
  });
  if (query === '') {
    return null;
  }
  const items = data === undefined ? 0 : data.ideas_total + data.archived_ideas_total;
  const goals = data?.milestones_total ?? 0;
  const onMore = (next: number): void => {
    setMore({ query, limit: next });
  };
  const showMore = (
    <div className="total">
      <button
        type="button"
        className="button"
        onClick={() => {
          onMore(limit + FIRST_TASKS);
        }}
      >
        Show more
      </button>
    </div>
  );
  return (
    <>
      {(data === undefined || error !== null) && <Pending error={error} />}
      {data !== undefined && (data.total > 0 || (goals === 0 && items === 0)) && (
        <TaskResults
          tasks={data.tasks}
          total={data.total}
          limit={limit}
          sort={data.sort}
          onMore={onMore}
        />
      )}
      {goals > 0 && data !== undefined && (
        <>
          <p className="total muted" role="status">
            {goals === 1 ? '1 milestone' : `${goals} milestones`}
          </p>
          <MilestoneRows milestones={data.milestones} />
          {data.milestones.length < goals && limit < MOST_TASKS && showMore}
        </>
      )}
      {items > 0 && data !== undefined && (
        <>
          <p className="total muted" role="status">
            {items === 1 ? '1 item' : `${items} items`}
          </p>
          <IdeaRows ideas={data.ideas} />
          {data.ideas.length < items && limit < MOST_TASKS && showMore}
        </>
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
        <label className="check">
          <input
            type="checkbox"
            checked={showsArchived(search)}
            onChange={({ target }) => {
              setWritten(text.trim() === '' ? '' : text);
              navigate(pathOf(text, search, target.checked), { replace: true });
            }}
          />
          Archived ideas
        </label>
      </form>
      <Results query={query.trim()} />
    </>
  );
}
