// The page of a saved view (SPEC.md, R-034). The server says which tasks it has.
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import type { JSX } from 'react';
import { Link, useLocation, useSearch } from 'wouter';
import type { Board, ViewPage as ViewData } from '../../shared/schemas.ts';
import { ApiError, leave, queries, sortIn } from '../api.ts';
import { ActorLabel, DialogButton, Pending, SendForm } from '../parts.tsx';
import { FIRST_TASKS, MORE_CARDS, useMore } from '../more.ts';
import { ProjectMenu } from '../project-menu.tsx';
import { TaskResults } from '../results.tsx';
import { ViewButton } from '../view-button.tsx';
import { BoardView } from './board.tsx';
import { calendarIn, CalendarLinks, CalendarView, nameOfPeriod } from './calendar.tsx';
import { RoadmapView, ScaleLinks } from './roadmap.tsx';

function Head({ view }: { view: ViewData }): JSX.Element {
  const { name, created_by, actions } = view;
  return (
    <>
      <title>{`${name} · Docket`}</title>
      <header className="top">
        <h1>{name}</h1>
        <ActorLabel actor={created_by} />
        <span className="space" />
        <ProjectMenu label={name} view={view.view} />
        {view.layout === 'roadmap' && <ScaleLinks />}
        {view.layout === 'calendar' && (
          <CalendarLinks calendar={view}>
            <h2>{nameOfPeriod(view)}</h2>
          </CalendarLinks>
        )}
        <ViewButton view={view} />
        {actions.includes('delete') && (
          <DialogButton label="Delete" title={`Delete ${name}`}>
            {(close) => (
              <SendForm
                method="DELETE"
                path={`/api/views/${view.view}`}
                label="Delete view"
                tone="danger"
                cancelLabel="Back"
                onCancel={close}
                onDone={() => {
                  close();
                  leave(`/views/${view.view}`, '/board');
                }}
              />
            )}
          </DialogButton>
        )}
      </header>
    </>
  );
}

const toBoard = (view: ViewData): Pick<Board, 'project' | 'by' | 'columns'> => ({
  project: null,
  ...(view.layout === 'board'
    ? { by: view.by, columns: view.columns }
    : { by: 'category', columns: [] }),
});

function ViewBoard({
  view,
  more,
  onMore,
}: {
  view: ViewData;
  more: number;
  onMore: () => void;
}): JSX.Element {
  const query = useQuery({
    ...queries.view(String(view.view), more),
    placeholderData: keepPreviousData,
    select: toBoard,
  });
  return <BoardView query={query} head={<Head view={view} />} onMore={onMore} />;
}

export function ViewPage({ number }: { number: string }): JSX.Element {
  const [more, setMore] = useMore(number);
  const search = useSearch();
  const [path] = useLocation();
  const sort = sortIn(search);
  const address = calendarIn(search);
  const { data, error, dataUpdatedAt } = useQuery({
    ...queries.view(number, more, { ...sort, ...address }),
    // The list of before stays until the longer or newly sorted one is there.
    placeholderData: keepPreviousData,
  });
  // A view that was deleted a moment ago is still in the memory of the page.
  const isRefused = error instanceof ApiError && (error.status === 400 || error.status === 404);
  if (data === undefined || isRefused) {
    return (
      <>
        <Pending error={error} />
        {/* The address can name a date that does not exist. */}
        {isRefused && error.status === 400 && Object.keys(address).length > 0 && (
          <Link href={path} className="button">
            Today
          </Link>
        )}
      </>
    );
  }
  if (data.layout === 'board') {
    return (
      <ViewBoard
        view={data}
        more={more}
        onMore={() => {
          setMore(more + MORE_CARDS);
        }}
      />
    );
  }
  if (data.layout === 'roadmap') {
    return (
      <>
        <Head view={data} />
        <RoadmapView roadmap={data} updatedAt={dataUpdatedAt} />
      </>
    );
  }
  if (data.layout === 'calendar') {
    return (
      <>
        <Head view={data} />
        <CalendarView calendar={data} updatedAt={dataUpdatedAt} />
      </>
    );
  }
  return (
    <>
      <Head view={data} />
      <TaskResults
        tasks={data.tasks}
        total={data.total}
        groups={data.groups}
        sort={data.sort}
        onMore={() => {
          setMore(more + FIRST_TASKS);
        }}
      />
    </>
  );
}
