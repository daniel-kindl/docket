// The search (SPEC.md, R-043). The address keeps the query, and the server searches.
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useEffect, useRef, useState, type JSX, type KeyboardEvent, type ReactNode } from 'react';
import { Link, useLocation, useSearch } from 'wouter';
import type { FindPage, Matches } from '../../shared/schemas.ts';
import { client, queries } from '../api.ts';
import { formatMinutes, IDEA_STATE_NAMES, milestoneWhen, stateName } from '../format.ts';
import { circleOf, StatusCircle } from '../icons.tsx';
import { ActorIcon, ActorLabel, Pending } from '../parts.tsx';
import { FIRST_TASKS, useMore } from '../more.ts';
import { focusInPlace } from '../place.ts';

/** A search starts after this pause in the typing. */
const PAUSE = 200;

const showsArchived = (search: string): boolean =>
  new URLSearchParams(search).get('archived') === 'true';

/** The query first, then the choice of the archived items, which stays. */
function pathOf(query: string, isArchived: boolean): string {
  const params = new URLSearchParams({
    ...(query.trim() === '' ? {} : { q: query }),
    ...(isArchived ? { archived: 'true' } : {}),
  }).toString();
  return params === '' ? '/search' : `/search?${params}`;
}

interface Result {
  key: string;
  href: string;
  /** What it is, as a sign before it. */
  sign?: ReactNode;
  title: ReactNode;
  /** Where the words are, when the title does not have them. */
  excerpt?: ReactNode;
  detail: ReactNode;
}

interface Group {
  name: string;
  /** All that was found, also what is not in the answer. */
  total: number;
  /** How the status names one of them, and several. */
  words: [one: string, more: string];
  results: Result[];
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

function groupsOf(data: FindPage): Group[] {
  const { tasks, total, milestones, milestones_total, ideas, comments, comments_total } = data;
  const groups: Group[] = [
    {
      name: 'Tasks',
      total,
      words: ['task', 'tasks'],
      results: tasks.map(({ id, title, project_name, matches, excerpt, ...task }) => ({
        key: id,
        href: `/tasks/${id}`,
        sign: (
          <>
            <StatusCircle of={circleOf(task)} />
            <span className="hidden-text">{stateName(task)}</span>
          </>
        ),
        title: marked(title, matches),
        excerpt: excerpt !== null && marked(excerpt.text, excerpt.matches),
        detail: project_name,
      })),
    },
    {
      name: 'Milestones',
      total: milestones_total,
      words: ['milestone', 'milestones'],
      results: milestones.map(({ milestone, project, project_name, name, matches, ...when }) => ({
        key: String(milestone),
        href: `/projects/${project}?milestone=${milestone}`,
        title: marked(name, matches),
        detail: `${project_name}, ${when.state === 'reached' ? 'Reached' : milestoneWhen(when)}`,
      })),
    },
    {
      name: 'Comments',
      total: comments_total,
      words: ['comment', 'comments'],
      results: comments.map(({ number, task, by, text, matches }) => ({
        key: String(number),
        href: `/tasks/${task}`,
        sign: <ActorIcon actor={by} />,
        title: marked(text, matches),
        detail: task,
      })),
    },
    {
      name: 'Ideas',
      total: data.all_ideas_total,
      words: ['idea', 'ideas'],
      results: ideas.map(({ number, line, state, created_by, minutes, matches }) => ({
        key: String(number),
        href: `/dump/${number}`,
        title: line === '' ? `Idea ${number}` : marked(line, matches),
        detail: (
          <>
            <ActorLabel actor={created_by} /> {formatMinutes(minutes)}, {IDEA_STATE_NAMES[state]}
          </>
        ),
      })),
    },
  ];
  return groups.filter(({ results }) => results.length > 0);
}

function GroupList({ group, onMore }: { group: Group; onMore: () => void }): JSX.Element {
  const { name, total, results } = group;
  return (
    <section aria-label={name}>
      <h2>
        {name} <span className="muted">{total}</span>
      </h2>
      <ul>
        {results.map(({ key, href, sign, title, excerpt, detail }) => (
          <li key={key}>
            <Link href={href} className="hit">
              {sign}
              <span className="hit-text">
                <span className="hit-title">{title}</span>
                {excerpt !== undefined && excerpt !== false && (
                  <span className="muted">{excerpt}</span>
                )}
              </span>
              <span className="muted">{detail}</span>
            </Link>
          </li>
        ))}
      </ul>
      {results.length < total && (
        <button type="button" className="button" onClick={onMore}>
          Show more
        </button>
      )}
    </section>
  );
}

function Results({ groups, onMore }: { groups: Group[]; onMore: () => void }): JSX.Element {
  return (
    <>
      <p className="hidden-text" role="status">
        {groups
          .map(({ total, words: [one, more] }) => `${total} ${total === 1 ? one : more}`)
          .join(', ')}
      </p>
      <div className="found">
        {[
          ['Tasks', 'Milestones'],
          ['Comments', 'Ideas'],
        ].map((names) => (
          <div key={names[0]}>
            {groups
              .filter(({ name }) => names.includes(name))
              .map((group) => (
                <GroupList key={group.name} group={group} onMore={onMore} />
              ))}
          </div>
        ))}
      </div>
    </>
  );
}

/** An element of the page: its group, and how many results of the group are before it. */
interface Place {
  element: Element;
  group: string | null;
  place: number;
}

function placeOf(element: Element): Place {
  const group = element.closest('section');
  const before = [...(group?.querySelectorAll('.hit') ?? [])].filter(
    (hit) => (hit.compareDocumentPosition(element) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0,
  );
  return { element, group: group?.getAttribute('aria-label') ?? null, place: before.length };
}

export function SearchPage(): JSX.Element {
  const [, navigate] = useLocation();
  const search = useSearch();
  const isArchived = showsArchived(search);
  const query = new URLSearchParams(search).get('q') ?? '';
  const [text, setText] = useState(query);
  const [written, setWritten] = useState(query);
  // Another link or the history changed the address.
  if (written !== query) {
    setWritten(query);
    setText(query);
  }
  const pageRef = useRef<HTMLDivElement>(null);
  const fieldRef = useRef<HTMLInputElement>(null);
  /** What the field has now, and nothing when the page is gone. */
  const latestRef = useRef<string | null>(text);
  // Not autoFocus: a dialog that closes with the same click would take the focus back.
  useEffect(() => {
    focusInPlace(fieldRef.current);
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
      const path = pathOf(text, isArchived);
      setWritten(new URLSearchParams(path.split('?')[1]).get('q') ?? '');
      navigate(path, { replace: true });
    }, PAUSE);
    return () => {
      window.clearTimeout(timer);
    };
  }, [text, query, isArchived, navigate]);

  const asked = query.trim();
  const [more, setMore] = useMore(`${isArchived} ${asked}`);
  const { data, error, isPlaceholderData } = useQuery({
    ...queries.find(asked, FIRST_TASKS + more, isArchived),
    enabled: asked !== '',
    // The list of the text before stays until the new one is there.
    placeholderData: keepPreviousData,
  });
  const groups = data === undefined || asked === '' ? [] : groupsOf(data);

  /** Opens the task that the text names by its ID, else the first result. */
  const open = async (): Promise<void> => {
    const wanted = text.trim();
    if (wanted === '') {
      return;
    }
    // Without a wait for the pause. A refusal shows in the list, which asks for the same text.
    const found = await client
      .query(queries.find(wanted, FIRST_TASKS, isArchived))
      .catch(() => null);
    if (latestRef.current !== text || found === null) {
      return;
    }
    const href =
      found.opens === null ? groupsOf(found)[0]?.results[0]?.href : `/tasks/${found.opens}`;
    if (href !== undefined) {
      const isSame = wanted === asked;
      // The way back leads to this text, and to as many results.
      navigate(pathOf(text, isArchived), {
        replace: true,
        state: isSame ? (history.state as unknown) : null,
      });
      navigate(href);
    }
  };
  // "Show more" and a result can leave the page. Then the focus goes to the result of the same
  // group that has their place now.
  const focusedRef = useRef<Place>(undefined);
  useEffect(() => {
    const focused = focusedRef.current;
    if (focused === undefined) {
      return;
    }
    if (focused.element.isConnected) {
      // The results before it can be others now.
      focusedRef.current = placeOf(focused.element);
      return;
    }
    focusedRef.current = undefined;
    if (document.activeElement === document.body) {
      const group = [...(pageRef.current?.querySelectorAll('section') ?? [])].find(
        (section) => section.getAttribute('aria-label') === focused.group,
      );
      const hits = [...(group?.querySelectorAll<HTMLElement>('.hit') ?? [])];
      (hits[focused.place] ?? hits.at(-1) ?? fieldRef.current)?.focus();
    }
  });

  /** The arrow keys go through the field and the results. */
  const step = (event: KeyboardEvent): void => {
    const by = { ArrowDown: 1, ArrowUp: -1 }[event.key];
    // The list of the text before leaves in a moment, and the focus with it.
    if (by === undefined || text.trim() !== asked || isPlaceholderData) {
      return;
    }
    const places = [...(pageRef.current?.querySelectorAll<HTMLElement>('#search, .hit') ?? [])];
    const from = places.findIndex((place) => place === document.activeElement);
    if (from !== -1) {
      event.preventDefault();
      places[(from + by + places.length) % places.length]?.focus();
    }
  };

  return (
    <div
      className="work-page search-page"
      ref={pageRef}
      onKeyDown={step}
      onFocus={({ target }) => {
        focusedRef.current = placeOf(target);
      }}
    >
      <title>Search · Docket</title>
      <h1 className="hidden-text">Search</h1>
      <div className="way">
        <span className="here">Search</span>
        <span className="space" />
        <label className="check">
          <input
            type="checkbox"
            checked={isArchived}
            onChange={({ target }) => {
              setWritten(text.trim() === '' ? '' : text);
              navigate(pathOf(text, target.checked), { replace: true });
            }}
          />
          Archived ideas
        </label>
      </div>
      <form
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
      {asked !== '' && (data === undefined || error !== null) && <Pending error={error} />}
      {asked !== '' && data !== undefined && error === null && groups.length === 0 && (
        <p className="muted" role="status">
          Nothing found
        </p>
      )}
      {groups.length > 0 && (
        <Results
          groups={groups}
          onMore={() => {
            setMore(more + FIRST_TASKS);
          }}
        />
      )}
    </div>
  );
}
