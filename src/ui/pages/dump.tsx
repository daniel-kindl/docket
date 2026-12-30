// The Dump (SPEC.md, R-048): the list of its items, and a page for each. The address keeps the
// state of the list, and the server selects.
import { useQuery } from '@tanstack/react-query';
import { use, useEffect, useRef, useState, type JSX } from 'react';
import { Link, useSearch } from 'wouter';
import type { IdeaRow } from '../../shared/schemas.ts';
import { leave, queries } from '../api.ts';
import { hasFiles, useGivenFiles } from '../attach.tsx';
import { formatMinutes, IDEA_STATE_NAMES } from '../format.ts';
import '../dump.css';
import '../head.css';
import { AddIdeaContext } from '../idea-form.tsx';
import { useKeptFocus } from '../kept-focus.ts';
import { ActorLabel, LaterError, Pending, PlainText } from '../parts.tsx';
import { MakeTask, OpenIdea } from './idea.tsx';
import { useMore } from '../more.ts';
import { focusInPlace } from '../place.ts';

/** How many ideas the list shows at first, and adds on request. */
const PAGE = 50;
const FIRST_STATE = 'new';

const withState = (path: string, state: string): string =>
  state === FIRST_STATE ? path : `${path}?${new URLSearchParams({ state }).toString()}`;

/** What the server counted, in words. */
const toHeadline = (state: string, total: number): string =>
  `${total === 0 ? 'No' : total} ${state} ${total === 1 ? 'idea' : 'ideas'}`;

function Row({ idea, href }: { idea: IdeaRow; href: string }): JSX.Element {
  const { number, line, excerpt, image, created_by, minutes, files, tasks, more_tasks } = idea;
  const [task] = tasks;
  return (
    <li className="idea">
      {image !== null && (
        <img
          src={`/api/ideas/files/${image}/preview`}
          alt=""
          loading="lazy"
          className="thumbnail"
        />
      )}
      <div className="idea-text">
        <Link href={href} className="idea-title" data-idea={number}>
          {line === '' ? `Idea ${number}` : line}
        </Link>
        <PlainText text={excerpt} />
        {(files > 0 || task !== undefined) && (
          <div className="meta">
            {files > 0 && <span>{files === 1 ? '1 file' : `${files} files`}</span>}
            {task !== undefined && (
              <span>
                Used in <Link href={`/tasks/${task.id}`}>{task.title}</Link>
                {more_tasks > 0 && ` and ${more_tasks} more`}
              </span>
            )}
          </div>
        )}
      </div>
      <div className="meta">
        <ActorLabel actor={created_by} />
        {idea.projects.length > 0 && <span>{idea.projects.join(', ')}</span>}
        <span>{formatMinutes(minutes)}</span>
      </div>
      <MakeTask
        number={number}
        title={line}
        project={idea.suggested_project}
        className="button"
        name={`Make a task of idea ${number}`}
      />
    </li>
  );
}

function List({
  state,
  limit,
  onMore,
  returned,
}: {
  state: string;
  limit: number;
  onMore: () => void;
  /** The item whose page the owner came back from. */
  returned: string | undefined;
}): JSX.Element {
  const addIdea = use(AddIdeaContext);
  const { headingRef, onFocus } = useKeptFocus();
  const listRef = useRef<HTMLUListElement>(null);
  const { data, error } = useQuery({
    ...queries.ideas(state, limit),
    // The list of before stays until the longer one is there.
    placeholderData: (before, query) => (query?.queryKey[1] === state ? before : undefined),
  });
  useGivenFiles(true, addIdea);
  const returnedRef = useRef(returned);
  const isLoaded = data !== undefined || error !== null;
  useEffect(() => {
    if (returnedRef.current !== undefined && isLoaded) {
      // The focus is where it was. The item can be in another list now.
      const row = listRef.current?.querySelector<HTMLElement>(
        `[data-idea="${CSS.escape(returnedRef.current)}"]`,
      );
      if (document.activeElement === document.body) {
        focusInPlace(row ?? headingRef.current);
      }
      returnedRef.current = undefined;
    }
  }, [isLoaded, headingRef]);
  return (
    <div className="work-page dump-page" onFocus={onFocus}>
      <title>Dump · Docket</title>
      <div className="way">
        <span className="here">Dump</span>
        <span className="space" />
        <div className="segments" role="group" aria-label="State">
          {Object.entries(IDEA_STATE_NAMES).map(([one, name]) => (
            <Link
              key={one}
              href={withState('/dump', one)}
              aria-current={one === state ? 'true' : undefined}
            >
              {name}
            </Link>
          ))}
        </div>
      </div>
      <h1 className="title" ref={headingRef} tabIndex={-1}>
        {data === undefined ? 'Dump' : toHeadline(state, data.total)}
      </h1>
      <div className="dump-parts">
        <button
          type="button"
          className="write-idea"
          onClick={() => {
            addIdea();
          }}
          onDragOver={(event) => {
            if (hasFiles(event.dataTransfer)) {
              event.preventDefault();
            }
          }}
        >
          Text, link or file
        </button>
        <div>
          {data === undefined ? <Pending error={error} /> : <LaterError error={error} />}
          {data !== undefined && data.ideas.length > 0 && (
            <ul aria-label="Ideas" ref={listRef}>
              {data.ideas.map((idea) => (
                <Row
                  key={idea.number}
                  idea={idea}
                  href={withState(`/dump/${idea.number}`, state)}
                />
              ))}
            </ul>
          )}
          {data !== undefined && data.ideas.length < data.total && (
            <div className="more-ideas">
              <button type="button" className="button" onClick={onMore}>
                Show more
              </button>
              <span className="muted">
                {data.ideas.length} of {data.total}
              </span>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

export function DumpPage({ opened }: { opened?: string }): JSX.Element {
  const state = new URLSearchParams(useSearch()).get('state') ?? FIRST_STATE;
  const [more, setMore] = useMore(state);
  const [last, setLast] = useState(opened);
  if (opened !== undefined && opened !== last) {
    setLast(opened);
  }
  const [hadList, setHadList] = useState(opened === undefined);
  if (opened === undefined && !hadList) {
    setHadList(true);
  }
  if (opened !== undefined) {
    const back = withState('/dump', state);
    return (
      <OpenIdea
        key={opened}
        number={opened}
        back={back}
        takesFocus={hadList}
        onDeleted={() => {
          leave(`/dump/${opened}`, back);
        }}
      />
    );
  }
  return (
    <List
      state={state}
      limit={PAGE + more}
      onMore={() => {
        setMore(more + PAGE);
      }}
      returned={last}
    />
  );
}
