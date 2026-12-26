// The list of the Dump (SPEC.md, R-048). The address keeps the state, and the server selects.
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { use, useState, type JSX } from 'react';
import { Link, useLocation, useSearch } from 'wouter';
import { queries } from '../api.ts';
import { formatMinutes, IDEA_STATE_NAMES } from '../format.ts';
import { AddIdeaContext } from '../idea-form.tsx';
import { ActorLabel, Pending } from '../parts.tsx';

/** One page of the list, and as many as the server gives at most. */
const PAGE = 50;
const MOST = 1_000;

function List({ state }: { state: string | null }): JSX.Element {
  const [limit, setLimit] = useState(PAGE);
  const { data, error } = useQuery({
    ...queries.ideas(state, limit),
    // The list of before stays until the longer one is there.
    placeholderData: keepPreviousData,
  });
  return (
    <>
      {(data === undefined || error !== null) && <Pending error={error} />}
      {data !== undefined && (
        <>
          <p className="total muted">{data.total === 1 ? '1 item' : `${data.total} items`}</p>
          <ul>
            {data.ideas.map(({ number, line, state: shown, created_by, minutes, files }) => (
              <li key={number}>
                <Link href={`/dump/${number}`} className="row status" data-idea={number}>
                  <span className="wide">{line === '' ? `Idea ${number}` : line}</span>
                  {files > 0 && (
                    <span className="muted">{files === 1 ? '1 file' : `${files} files`}</span>
                  )}
                  <span className="state muted">{IDEA_STATE_NAMES[shown]}</span>
                  <ActorLabel actor={created_by} />
                  <span className="muted age">{formatMinutes(minutes)}</span>
                </Link>
              </li>
            ))}
          </ul>
          {data.ideas.length < data.total && limit < MOST && (
            <div className="show-more">
              <button
                type="button"
                className="button"
                onClick={() => {
                  setLimit(Math.min(limit + PAGE, MOST));
                }}
              >
                Show more
              </button>
            </div>
          )}
        </>
      )}
    </>
  );
}

export function DumpPage(): JSX.Element {
  const [, navigate] = useLocation();
  const addIdea = use(AddIdeaContext);
  const state = new URLSearchParams(useSearch()).get('state');
  return (
    <>
      <title>Dump · Docket</title>
      <header className="top">
        <h1>Dump</h1>
        <span className="space" />
        <button type="button" className="button main" onClick={addIdea}>
          Add idea
        </button>
      </header>
      <div className="filter">
        <label className="field">
          State
          <select
            value={state ?? ''}
            onChange={({ target }) => {
              const params = new URLSearchParams({ state: target.value });
              navigate(target.value === '' ? '/dump' : `/dump?${params.toString()}`);
            }}
          >
            <option value="">New and used</option>
            {Object.entries(IDEA_STATE_NAMES).map(([value, name]) => (
              <option key={value} value={value}>
                {name}
              </option>
            ))}
          </select>
        </label>
      </div>
      <List key={state ?? ''} state={state} />
    </>
  );
}
