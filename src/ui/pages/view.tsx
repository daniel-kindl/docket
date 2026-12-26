// The page of a saved view (SPEC.md, R-034). The server says which tasks it has.
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useState, type JSX } from 'react';
import { useSearch } from 'wouter';
import type { Board, ViewPage as ViewData } from '../../shared/schemas.ts';
import { ApiError, leave, queries, sortIn } from '../api.ts';
import { ActorLabel, DialogButton, FIRST_TASKS, Pending, SendForm } from '../parts.tsx';
import { TaskResults } from '../results.tsx';
import { ViewButton } from '../view-button.tsx';
import { BoardView } from './board.tsx';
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
        {view.layout === 'roadmap' && <ScaleLinks />}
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

const toBoard = (view: ViewData): Board => ({
  project: null,
  ...(view.layout === 'board'
    ? { by: view.by, columns: view.columns }
    : { by: 'category', columns: [] }),
});

function ViewBoard({ view }: { view: ViewData }): JSX.Element {
  const query = useQuery({ ...queries.view(String(view.view), FIRST_TASKS), select: toBoard });
  return <BoardView query={query} head={() => <Head view={view} />} />;
}

export function ViewPage({ number }: { number: string }): JSX.Element {
  const [limit, setLimit] = useState(FIRST_TASKS);
  const sort = sortIn(useSearch());
  const { data, error, dataUpdatedAt } = useQuery({
    ...queries.view(number, limit, sort),
    // The list of before stays until the longer or newly sorted one is there.
    placeholderData: keepPreviousData,
  });
  // A view that was deleted a moment ago is still in the memory of the page.
  if (data === undefined || (error instanceof ApiError && error.status === 404)) {
    return <Pending error={error} />;
  }
  if (data.layout === 'board') {
    return <ViewBoard view={data} />;
  }
  if (data.layout === 'roadmap') {
    return (
      <>
        <Head view={data} />
        <RoadmapView roadmap={data} updatedAt={dataUpdatedAt} />
      </>
    );
  }
  return (
    <>
      <Head view={data} />
      <TaskResults
        tasks={data.tasks}
        total={data.total}
        limit={limit}
        sort={data.sort}
        onMore={setLimit}
      />
    </>
  );
}
