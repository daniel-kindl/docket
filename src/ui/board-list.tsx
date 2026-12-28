// The list layout of a board: its columns as groups of rows. The owner selects tasks here.
import { useRef, type JSX, type ReactNode } from 'react';
import { Link, useLocation } from 'wouter';
import type { BoardCard, BoardColumn } from '../shared/schemas.ts';
import { canFold, inOrder, StateMarks, useFolding } from './columns.tsx';
import { formatDay } from './format.ts';
import { Icon } from './icons.tsx';
import { ActorIcon, PriorityMark } from './parts.tsx';
import { Pick, useSelection, type Picking } from './selection.tsx';
import './list.css';

function Row({ card, ...picking }: Picking & { card: BoardCard }): JSX.Element {
  const [, navigate] = useLocation();
  const { id, title, color, priority, milestone, due, holder, handed_by } = card;
  const actor = holder ?? handed_by;
  return (
    <li
      data-task={id}
      className={`task-row ${priority ?? 'normal'}${picking.selected.has(id) ? ' picked' : ''}`}
      onClick={({ target }) => {
        // The whole row opens the task. Its link and its checkbox do their own.
        if (target instanceof Element && target.closest('a, .pick') === null) {
          navigate(`/tasks/${id}`);
        }
      }}
    >
      <Pick id={id} {...picking} />
      <span className="task-id muted">
        <span className="dot" data-color={color} />
        {id}
      </span>
      <Link href={`/tasks/${id}`} className="card-title">
        {title}
      </Link>
      <span className="meta task-marks">
        <StateMarks card={card} />
        {priority !== null && priority !== 'normal' && <PriorityMark priority={priority} />}
      </span>
      <span className="task-goal muted">{milestone}</span>
      <span className="task-due muted">{due !== null && formatDay(due)}</span>
      <span className="task-actor">{actor !== null && <ActorIcon actor={actor} />}</span>
    </li>
  );
}

export function BoardList({
  columns,
  newTask,
}: {
  columns: BoardColumn[];
  /** The button below the rows of Ready. */
  newTask: ReactNode;
}): JSX.Element {
  const ref = useRef<HTMLDivElement>(null);
  const { isFolded, toggle } = useFolding();
  const groups = inOrder(columns);
  // A task with several labels is in several groups.
  const ids = [
    ...new Set(
      groups.flatMap((column) => (isFolded(column) ? [] : column.cards.map(({ id }) => id))),
    ),
  ];
  const { announced, picking, bar } = useSelection(ids, {
    className: 'selection below',
    onEmpty: (last) => {
      const root = ref.current;
      const next =
        root?.querySelector<HTMLElement>(`[data-task="${CSS.escape(last)}"] input`) ??
        root?.querySelector<HTMLElement>('[data-task] input, h2 button');
      next?.focus();
    },
  });
  const ready = columns.find(({ category }) => category === 'ready');
  return (
    <div className="board-list" ref={ref}>
      <p className="hidden-text" role="status">
        {announced}
      </p>
      {groups.map((column) => {
        const { name, waits, total, cards } = column;
        const heading = (
          <>
            {name} <span className="muted">{total}</span>
          </>
        );
        return (
          <section
            key={column.column}
            className={waits ? 'needs-you' : undefined}
            aria-label={name}
          >
            <h2>
              {canFold(column) ? (
                <button
                  type="button"
                  aria-expanded={!isFolded(column)}
                  onClick={() => {
                    toggle(column.column);
                  }}
                >
                  <Icon name="open" />
                  {heading}
                </button>
              ) : (
                heading
              )}
            </h2>
            {!isFolded(column) && cards.length > 0 && (
              <ul>
                {cards.map((card) => (
                  <Row key={card.id} card={card} {...picking} />
                ))}
              </ul>
            )}
            {column === ready && newTask}
          </section>
        );
      })}
      {bar}
    </div>
  );
}
