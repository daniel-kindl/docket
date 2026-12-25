// The page of a saved view (SPEC.md, R-034). The server says which tasks it has.
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useState, type JSX } from 'react';
import type { Board, ViewPage as ViewData } from '../../shared/schemas.ts';
import { ApiError, leave, queries } from '../api.ts';
import {
  ActorLabel,
  DialogButton,
  FIRST_TASKS,
  Pending,
  SendForm,
  TaskResults,
} from '../parts.tsx';
import { ViewButton } from '../view-button.tsx';
import { BoardView } from './board.tsx';

function Head({ view }: { view: ViewData }): JSX.Element {
  const { name, created_by, actions } = view;
  return (
    <>
      <title>{`${name} · Docket`}</title>
      <header className="top">
        <h1>{name}</h1>
        {created_by.kind === 'agent' && <ActorLabel actor={created_by} />}
        <span className="space" />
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
  columns: view.layout === 'board' ? view.columns : [],
});

function ViewBoard({ view }: { view: ViewData }): JSX.Element {
  const query = useQuery({ ...queries.view(String(view.view), FIRST_TASKS), select: toBoard });
  return <BoardView query={query} head={() => <Head view={view} />} />;
}

export function ViewPage({ number }: { number: string }): JSX.Element {
  const [limit, setLimit] = useState(FIRST_TASKS);
  const { data, error } = useQuery({
    ...queries.view(number, limit),
    // The list of before stays until the longer one is there.
    placeholderData: keepPreviousData,
  });
  // A view that was deleted a moment ago is still in the memory of the page.
  if (data === undefined || (error instanceof ApiError && error.status === 404)) {
    return <Pending error={error} />;
  }
  if (data.layout === 'board') {
    return <ViewBoard view={data} />;
  }
  return (
    <>
      <Head view={data} />
      <TaskResults tasks={data.tasks} total={data.total} limit={limit} onMore={setLimit} />
    </>
  );
}
