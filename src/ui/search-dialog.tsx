// The search from each page (SPEC.md, R-043). It shows the first results of each kind, and the page
// of the search has all of them.
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useEffect, useId, useRef, useState, type JSX, type ReactNode } from 'react';
import { Link, useLocation } from 'wouter';
import type { FindPage, Matches } from '../shared/schemas.ts';
import { client, queries } from './api.ts';
import { formatMinutes, IDEA_STATE_NAMES, milestoneWhen } from './format.ts';
import { Icon } from './icons.tsx';
import { Dialog, Pending } from './parts.tsx';

/** A search starts after this pause in the typing. */
const PAUSE = 200;
/** How many of each kind the dialog shows. */
const FIRST = 6;

interface Result {
  href: string;
  sign: ReactNode;
  title: ReactNode;
  detail: string;
}

/** A title with the matches of the server. */
function marked(title: string, matches: Matches['matches']): ReactNode {
  let end = 0;
  return (
    <>
      {matches.map(([from, to]) => {
        const before = title.slice(end, from);
        end = to;
        return (
          <span key={from}>
            {before}
            <mark>{title.slice(from, to)}</mark>
          </span>
        );
      })}
      {title.slice(end)}
    </>
  );
}

const pageOf = (query: string, isArchived = false): string =>
  `/search?${new URLSearchParams({ q: query, ...(isArchived ? { archived: 'true' } : {}) }).toString()}`;

function groupsOf(query: string, data: FindPage): { name: string; results: Result[] }[] {
  const { tasks, milestones, ideas } = data;
  const isEmpty = tasks.length + milestones.length + ideas.length === 0;
  const more = {
    sign: <Icon name={isEmpty ? 'dump' : 'search'} />,
    detail: '',
    ...(isEmpty
      ? { href: pageOf(query, true), title: 'Look in the archived ideas' }
      : { href: pageOf(query), title: 'All results' }),
  };
  return [
    {
      name: 'Tasks',
      results: tasks.map(({ id, title, status, color, matches }) => ({
        href: `/tasks/${id}`,
        sign: <span className="dot" data-color={color} />,
        title: marked(title, matches),
        detail: `${id}, ${status.name}`,
      })),
    },
    {
      name: 'Milestones',
      results: milestones.map(({ milestone, project, name, matches, ...when }) => ({
        href: `/projects/${project}/milestones#milestone-${milestone}`,
        sign: <Icon name="flag" />,
        title: marked(name, matches),
        detail: `${project}, ${milestoneWhen(when)}`,
      })),
    },
    {
      name: 'Dump',
      results: ideas.map(({ number, line, state, minutes, matches }) => ({
        href: `/dump/${number}`,
        sign: <Icon name="dump" />,
        title: line === '' ? `Idea ${number}` : marked(line, matches),
        detail: `${IDEA_STATE_NAMES[state]}, ${formatMinutes(minutes)}`,
      })),
    },
    { name: 'More', results: [more] },
  ].filter(({ results }) => results.length > 0);
}

function Search({ close }: { close: () => void }): JSX.Element {
  const [, navigate] = useLocation();
  const [text, setText] = useState('');
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState(0);
  const listId = useId();
  const listRef = useRef<HTMLDivElement>(null);
  /** What the field has now, and nothing when the dialog is gone. */
  const latestRef = useRef<string | null>(text);
  useEffect(() => {
    latestRef.current = text;
    const timer = window.setTimeout(() => {
      setQuery(text.trim());
      setSelected(0);
    }, PAUSE);
    return () => {
      latestRef.current = null;
      window.clearTimeout(timer);
    };
  }, [text]);
  const { data, error, isPlaceholderData } = useQuery({
    ...queries.find(query, FIRST),
    enabled: query !== '',
    // The list of the text before stays until the new one is there.
    placeholderData: keepPreviousData,
  });
  const isShown = query !== '' && text.trim() !== '';
  const groups = isShown && data !== undefined ? groupsOf(query, data) : [];
  const results = groups.flatMap((group) => group.results);
  // The list of the text before has no selection, because Enter follows the text.
  const isCurrent = text.trim() === query && !isPlaceholderData;
  // A live change can make the list shorter.
  const current = isCurrent ? Math.min(selected, results.length - 1) : -1;

  const select = (next: number): void => {
    const index = (next + results.length) % results.length;
    setSelected(index);
    listRef.current?.querySelectorAll('[role="option"]')[index]?.scrollIntoView({
      block: 'nearest',
    });
  };
  const go = (href: string): void => {
    close();
    navigate(href);
  };
  /** Opens the task that the text names by its ID, else the selected result. */
  const open = async (): Promise<void> => {
    const asked = text.trim();
    if (asked === '') {
      return;
    }
    if (current > 0) {
      go(results[current]?.href ?? pageOf(asked));
      return;
    }
    // Without a wait for the pause. A refusal shows in the list, which asks for the same text.
    const found = await client.query(queries.find(asked, FIRST)).catch(() => null);
    if (latestRef.current === text && found !== null) {
      const first = groupsOf(asked, found)[0]?.results[0]?.href;
      go(found.opens === null ? (first ?? pageOf(asked)) : `/tasks/${found.opens}`);
    }
  };

  let index = 0;
  return (
    <>
      <form
        role="search"
        onSubmit={(event) => {
          event.preventDefault();
          void open();
        }}
      >
        <Icon name="search" />
        <input
          type="search"
          role="combobox"
          aria-label="Search"
          aria-expanded={results.length > 0}
          aria-controls={listId}
          aria-activedescendant={current >= 0 ? `${listId}-${current}` : undefined}
          autoComplete="off"
          maxLength={200}
          value={text}
          onChange={({ target }) => {
            setText(target.value);
          }}
          onKeyDown={(event) => {
            const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
            if (step !== undefined && results.length > 0) {
              event.preventDefault();
              if (isCurrent) {
                select(current + step);
              }
            }
          }}
        />
        <button type="button" className="button quiet" onClick={close}>
          Close
        </button>
      </form>
      {isShown && error !== null && <Pending error={error} />}
      {isShown && error === null && data !== undefined && groups.length === 1 && (
        <p className="muted" role="status">
          Nothing found
        </p>
      )}
      <div id={listId} ref={listRef} role="listbox" aria-label="Results" hidden={!isShown}>
        {groups.map(({ name, results: own }) => (
          <div key={name} role="group" aria-label={name}>
            {name !== 'More' && <h3 aria-hidden="true">{name}</h3>}
            {own.map(({ href, sign, title, detail }) => {
              const place = index++;
              return (
                <Link
                  key={href}
                  id={`${listId}-${place}`}
                  href={href}
                  role="option"
                  aria-selected={place === current}
                  tabIndex={-1}
                  onClick={close}
                >
                  {sign}
                  <span>
                    <span className="strong">{title}</span>
                    {detail !== '' && <span className="muted">{detail}</span>}
                  </span>
                </Link>
              );
            })}
          </div>
        ))}
      </div>
    </>
  );
}

export function SearchDialog({
  isOpen,
  onChange,
}: {
  isOpen: boolean;
  onChange: (isOpen: boolean) => void;
}): JSX.Element {
  return (
    <Dialog title="Search" className="find" isOpen={isOpen} onChange={onChange}>
      {(close) => <Search close={close} />}
    </Dialog>
  );
}
