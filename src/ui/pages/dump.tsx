// The Dump (SPEC.md, R-048): its items, and beside them the one that the owner reads. The address
// keeps the state, and the server selects.
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { use, useEffect, useRef, useState, type JSX } from 'react';
import { Link, useSearch } from 'wouter';
import type { IdeaRow } from '../../shared/schemas.ts';
import { leave, queries } from '../api.ts';
import { hasFiles, useGivenFiles } from '../attach.tsx';
import { formatMinutes, IDEA_STATE_NAMES } from '../format.ts';
import '../head.css';
import { AddIdeaContext } from '../idea-form.tsx';
import { Icon } from '../icons.tsx';
import { useIsPhone } from '../nav.tsx';
import { ActorLabel, Pending, PlainText } from '../parts.tsx';
import { IdeaSheet } from './idea.tsx';

/** One page of the list, and as many as the server gives at most. */
const PAGE = 50;
const MOST = 1_000;

const withState = (path: string, state: string | null): string =>
  state === null ? path : `${path}?${new URLSearchParams({ state }).toString()}`;

/** The first picture of an item, else a sign for a link or a text. */
function Thumbnail({ image, links }: Pick<IdeaRow, 'image' | 'links'>): JSX.Element {
  return (
    <span className="thumbnail">
      {image === null ? (
        <Icon name={links > 0 ? 'link' : 'dump'} />
      ) : (
        <img src={`/api/ideas/files/${image}/preview`} alt="" loading="lazy" />
      )}
    </span>
  );
}

function Row({
  idea: { number, line, excerpt, image, links, state, created_by, minutes, files },
  href,
  isCurrent,
}: {
  idea: IdeaRow;
  href: string;
  isCurrent: boolean;
}): JSX.Element {
  return (
    <Link
      href={href}
      className="item waits"
      aria-current={isCurrent ? 'true' : undefined}
      data-idea={number}
    >
      <Thumbnail image={image} links={links} />
      <span className="gist">
        <span className="meta">
          <ActorLabel actor={created_by} />
          {state === 'used' && <span className="strong">{IDEA_STATE_NAMES[state]}</span>}
          {files > 0 && <span>{files === 1 ? '1 file' : `${files} files`}</span>}
          <span className="end">{formatMinutes(minutes)}</span>
        </span>
        <span className="strong">{line === '' ? `Idea ${number}` : line}</span>
        <PlainText text={excerpt} />
      </span>
    </Link>
  );
}

function Empty({ state }: { state: string | null }): JSX.Element {
  const addIdea = use(AddIdeaContext);
  return (
    <div className="decision clear">
      <h2 className="title">{state === null ? 'The Dump is empty' : 'No ideas'}</h2>
      {state === null && (
        <button
          type="button"
          className="button main"
          onClick={() => {
            addIdea();
          }}
        >
          Add idea
        </button>
      )}
    </div>
  );
}

function Ideas({ state, opened }: { state: string | null; opened?: string }): JSX.Element {
  const [limit, setLimit] = useState(PAGE);
  const [shown, setShown] = useState<string>();
  /** The address and the list can have it for a moment longer. */
  const [deleted, setDeleted] = useState<string>();
  const isPhone = useIsPhone();
  const { data, error } = useQuery({
    ...queries.ideas(state, limit),
    // The list of before stays until the longer one is there.
    placeholderData: keepPreviousData,
  });
  // A new item comes first, but it must not replace what the owner reads. On the phone, no item is
  // open while the list is on the page.
  const first = data?.ideas.map(({ number }) => number.toString()).find((one) => one !== deleted);
  const read = opened ?? (shown === deleted ? undefined : shown) ?? first;
  if (read !== shown && read !== undefined) {
    setShown(read);
  }
  const current = isPhone ? opened : read;
  const listRef = useRef<HTMLUListElement>(null);
  const beforeRef = useRef(opened);
  useEffect(() => {
    // On the phone, the owner came back to the list. The focus is where it was.
    if (isPhone && opened === undefined && beforeRef.current !== undefined) {
      const row = `[data-idea="${beforeRef.current}"]`;
      // It can be in another list now.
      const place =
        listRef.current?.querySelector<HTMLElement>(row) ??
        listRef.current?.querySelector<HTMLElement>('[data-idea]') ??
        document.querySelector<HTMLElement>('main h1');
      place?.focus();
    }
    beforeRef.current = opened;
  }, [isPhone, opened]);
  const back = withState('/dump', state);
  return (
    <>
      <div className="queue">
        {(data === undefined || error !== null) && <Pending error={error} />}
        {data !== undefined && data.ideas.length > 0 && (
          <ul aria-label="Ideas" ref={listRef}>
            {data.ideas.map((idea) => (
              <li key={idea.number}>
                <Row
                  idea={idea}
                  href={withState(`/dump/${idea.number}`, state)}
                  isCurrent={idea.number.toString() === current}
                />
              </li>
            ))}
          </ul>
        )}
        {data !== undefined && data.ideas.length < data.total && (
          <div className="show-more">
            <span className="muted">
              {data.ideas.length} of {data.total}
            </span>
            {limit < MOST && (
              <button
                type="button"
                className="button"
                onClick={() => {
                  setLimit(Math.min(limit + PAGE, MOST));
                }}
              >
                Show more
              </button>
            )}
          </div>
        )}
      </div>
      {current !== undefined && (
        <IdeaSheet
          key={current}
          number={current}
          isOpened={opened !== undefined}
          back={back}
          onDeleted={() => {
            setDeleted(current);
            leave(`/dump/${current}`, back);
          }}
        />
      )}
      {current === undefined && data?.ideas.length === 0 && <Empty state={state} />}
    </>
  );
}

export function DumpPage({ opened }: { opened?: string }): JSX.Element {
  const addIdea = use(AddIdeaContext);
  const state = new URLSearchParams(useSearch()).get('state');
  const isOpened = opened !== undefined;
  // An opened item takes them for itself.
  useGivenFiles(!isOpened, addIdea);
  // The page has one main title: the item that the address names, else the Dump.
  const Heading = isOpened ? 'h2' : 'h1';
  return (
    <div className={isOpened ? 'split two opened' : 'split two'}>
      <title>{isOpened ? `Idea ${opened} · Docket` : 'Dump · Docket'}</title>
      <header className="top">
        <Heading tabIndex={-1}>Dump</Heading>
        <button
          type="button"
          className="drop"
          onClick={() => {
            addIdea();
          }}
          onDragOver={(event) => {
            if (hasFiles(event.dataTransfer)) {
              event.preventDefault();
            }
          }}
          onDrop={(event) => {
            if (hasFiles(event.dataTransfer)) {
              event.preventDefault();
              // An opened idea must not take them too.
              event.stopPropagation();
              addIdea([...event.dataTransfer.files]);
            }
          }}
        >
          <Icon name="add" />
          Text, link or file
        </button>
        <div className="chips" role="group" aria-label="State">
          {[null, ...Object.keys(IDEA_STATE_NAMES)].map((one) => (
            <Link
              key={one}
              href={withState('/dump', one)}
              aria-current={one === state ? 'true' : undefined}
            >
              {one === null ? 'New and used' : IDEA_STATE_NAMES[one as IdeaRow['state']]}
            </Link>
          ))}
        </div>
      </header>
      <Ideas key={state ?? ''} state={state} {...(isOpened ? { opened } : {})} />
    </div>
  );
}
