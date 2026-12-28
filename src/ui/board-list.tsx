// The list layout of a board: the tasks of its columns as one table. The owner selects tasks here.
import { useRef, type JSX, type ReactNode } from 'react';
import { Link, useLocation } from 'wouter';
import type { BoardCard, BoardColumn } from '../shared/schemas.ts';
import { canFold, FoldButton, inOrder, useFolding } from './columns.tsx';
import { formatDay } from './format.ts';
import { PriorityMark } from './parts.tsx';
import { Pick, useSelection, type Picking } from './selection.tsx';
import './list.css';

function Row({
  card,
  hasProject,
  ...picking
}: Picking & { card: BoardCard; hasProject: boolean }): JSX.Element {
  const [, navigate] = useLocation();
  const { id, title, project, needs_you, state, status, blocked, priority, due } = card;
  return (
    <tr
      data-task={id}
      className={picking.selected.has(id) ? 'picked' : undefined}
      onClick={({ target }) => {
        // The whole row opens the task. Its link and its checkbox do their own.
        if (target instanceof Element && target.closest('a, .select') === null) {
          navigate(`/tasks/${id}`);
        }
      }}
    >
      <td className="select">
        <Pick id={id} {...picking} />
      </td>
      <td className="subject">
        <Link href={`/tasks/${id}`} className="card-title">
          {title}
        </Link>
      </td>
      {hasProject && <td className="muted">{project}</td>}
      <td className="muted">
        {state}
        {needs_you && status !== null && `, ${status.name}`}
        {blocked && <span className="strong"> Blocked</span>}
      </td>
      <td>
        <PriorityMark priority={priority ?? 'normal'} />
      </td>
      <td className="muted short">{due !== null && formatDay(due)}</td>
    </tr>
  );
}

export function BoardList({
  columns,
  hasProject,
  onMore,
  newTask,
}: {
  columns: BoardColumn[];
  /** Whether the rows name their project. */
  hasProject: boolean;
  /** Asks for more of the finished tasks. */
  onMore: () => void;
  /** The button below the rows. */
  newTask: ReactNode;
}): JSX.Element {
  const ref = useRef<HTMLDivElement>(null);
  const { isFolded, toggle } = useFolding();
  const folding = columns.filter(canFold);
  const open = inOrder(columns).filter((column) => !isFolded(column));
  const shown = open.flatMap((column) => column.cards);
  // By label, a task is in the column of each of its labels.
  const cards = [...new Map(shown.map((card) => [card.id, card])).values()];
  const { announced, picking, bar } = useSelection(
    cards.map(({ id }) => id),
    {
      className: 'selection below',
      onEmpty: (last) => {
        const root = ref.current;
        const next =
          root?.querySelector<HTMLElement>(`[data-task="${CSS.escape(last)}"] input`) ??
          root?.querySelector<HTMLElement>('[data-task] input, [data-fold]');
        next?.focus();
      },
    },
  );
  return (
    <div className="board-list" ref={ref}>
      <p className="hidden-text" role="status">
        {announced}
      </p>
      {cards.length > 0 && (
        <table className="tasks">
          <thead>
            <tr>
              <td />
              {['Task', ...(hasProject ? ['Project'] : []), 'Status', 'Priority', 'Due'].map(
                (name) => (
                  <th key={name} scope="col">
                    {name}
                  </th>
                ),
              )}
            </tr>
          </thead>
          <tbody>
            {cards.map((card) => (
              <Row key={card.id} card={card} hasProject={hasProject} {...picking} />
            ))}
          </tbody>
        </table>
      )}
      {open.some((column) => column.cards.length < column.total) && (
        <button type="button" className="end-task" onClick={onMore}>
          Show more
        </button>
      )}
      {newTask}
      {folding.length > 0 && (
        <div className="folding">
          {folding.map((column) => (
            <FoldButton
              key={column.column}
              column={column}
              isFolded={isFolded(column)}
              onFold={() => {
                toggle(column.column);
              }}
            />
          ))}
        </div>
      )}
      {bar}
    </div>
  );
}
