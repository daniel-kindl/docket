// The list layout of a board: the tasks of its columns as one table. The owner selects tasks here.
import { useRef, type JSX, type ReactNode } from 'react';
import { Link, useLocation } from 'wouter';
import type { BoardCard, BoardColumn } from '../shared/schemas.ts';
import { canFold, FoldButton, inOrder, useFolding } from './columns.tsx';
import { actorName } from './format.ts';
import { StatusCircle } from './icons.tsx';
import { DueMark, PriorityMark, StaleMark } from './parts.tsx';
import { Pick, useSelection, type Picking } from './selection.tsx';
import './list.css';

function Row({
  card,
  hasProject,
  ...picking
}: Picking & { card: BoardCard; hasProject: boolean }): JSX.Element {
  const [, navigate] = useLocation();
  const { id, title, project, needs_you, waiting, state, status, category } = card;
  const { silent, blocked_by, priority } = card;
  const actor = card.holder ?? card.handed_by;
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
        <span className="with-circle">
          <StatusCircle of={waiting ? 'waiting' : category} />
          <Link href={`/tasks/${id}`} className="card-title">
            {title}
          </Link>
        </span>
      </td>
      {hasProject && <td className="muted">{project}</td>}
      <td className="muted state">
        {silent === null ? state : <StaleMark silent={silent} isShort />}
        {needs_you && status !== null && `, ${status.name}`}
        {blocked_by.length > 0 && (
          <span className="strong"> Blocked by {blocked_by.join(', ')}</span>
        )}
      </td>
      <td>{priority !== null && <PriorityMark priority={priority} />}</td>
      <td className="muted">{actor !== null && actorName(actor)}</td>
      <td className="muted short">
        <DueMark task={card} isNamed />
      </td>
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
  const { announced, picking, bar, moveDialog } = useSelection(
    cards.map(({ id }) => id),
    {
      className: 'selection below',
      movesOf: (id) => cards.find((card) => card.id === id)?.moves,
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
              {[
                'Task',
                ...(hasProject ? ['Project'] : []),
                'Status',
                'Priority',
                'Agent',
                'Due',
              ].map((name) => (
                <th key={name} scope="col">
                  {name}
                </th>
              ))}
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
      {moveDialog}
    </div>
  );
}
