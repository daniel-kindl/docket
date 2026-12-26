// The list layout of a search and of a view (SPEC.md, R-036): a table on the desktop, rows on the
// phone. The server sorts, and the address keeps the sort. The owner selects tasks here.
import { useEffect, useRef, useState, type JSX, type MouseEvent } from 'react';
import { Link, useLocation, useSearch } from 'wouter';
import type { TaskRow, ViewSort } from '../shared/schemas.ts';
import { formatDay, PRIORITY_NAMES } from './format.ts';
import { useIsPhone } from './nav.tsx';
import { ActorIcon, FIRST_TASKS, MOST_TASKS, TaskMarks, TaskRowContent } from './parts.tsx';
import { SelectionBar } from './selection.tsx';
import './list.css';

/** The names of the sortable fields, in the order of the columns. */
const FIELDS = {
  project: 'ID',
  title: 'Title',
  priority: 'Priority',
  due: 'Due',
  milestone: 'Milestone',
  status: 'Status',
};
type Field = keyof typeof FIELDS;

interface Sorting {
  by: string;
  descending: boolean;
  set: (by: string, descending: boolean) => void;
}

/** The sort of the address. */
function useSorting(): Sorting {
  const [path, navigate] = useLocation();
  const search = useSearch();
  const params = new URLSearchParams(search);
  return {
    by: params.get('sort') ?? '',
    descending: params.get('descending') === 'true',
    set: (by, descending) => {
      const next = new URLSearchParams(search);
      next.delete('sort');
      next.delete('descending');
      if (by !== '') {
        next.set('sort', by);
        if (descending) {
          next.set('descending', 'true');
        }
      }
      const rest = next.toString();
      navigate(rest === '' ? path : `${path}?${rest}`);
    },
  };
}

interface Picking {
  selected: Set<string>;
  pick: (id: string, isChecked: boolean, isRange: boolean) => void;
}

function Pick({ id, selected, pick }: Picking & { id: string }): JSX.Element {
  return (
    <label className="pick">
      <input
        type="checkbox"
        aria-label={`Select ${id}`}
        checked={selected.has(id)}
        onChange={({ target, nativeEvent }) => {
          // A change of a checkbox comes from a click, which also the keyboard makes.
          pick(id, target.checked, (nativeEvent as globalThis.MouseEvent).shiftKey);
        }}
      />
    </label>
  );
}

function PickAll({
  tasks,
  selected,
  ref,
  onChange,
}: {
  tasks: number;
  selected: number;
  ref: (element: HTMLInputElement | null) => void;
  onChange: (isChecked: boolean) => void;
}): JSX.Element {
  return (
    <label className="pick">
      <input
        ref={(element) => {
          if (element !== null) {
            element.indeterminate = selected > 0 && selected < tasks;
          }
          ref(element);
        }}
        type="checkbox"
        aria-label="Select all"
        checked={tasks > 0 && selected === tasks}
        onChange={({ target }) => {
          onChange(target.checked);
        }}
      />
    </label>
  );
}

/**
 * A click sorts, a second one turns it around, and a third goes back to the order of the list. When
 * that order is by this field already, the first click turns it around, so that each click shows.
 */
function SortHeader({
  field,
  sort,
  sorting: { by, descending, set },
}: {
  field: Field;
  /** What the rows are sorted by now. */
  sort: ViewSort | null;
  sorting: Sorting;
}): JSX.Element {
  const isSorted = sort?.by === field;
  const direction = sort?.descending === true ? 'descending' : 'ascending';
  return (
    <th scope="col" aria-sort={isSorted ? direction : undefined}>
      <button
        type="button"
        className="sort"
        onClick={() => {
          if (by !== field) {
            set(field, isSorted && !sort.descending);
          } else {
            set(descending ? '' : field, !descending);
          }
        }}
      >
        {FIELDS[field]}
        {isSorted && <span aria-hidden="true">{sort.descending ? ' ↓' : ' ↑'}</span>}
      </button>
    </th>
  );
}

function Table({
  tasks,
  sort,
  all,
  ...picking
}: Picking & { tasks: TaskRow[]; sort: ViewSort | null; all: JSX.Element }): JSX.Element {
  const [, navigate] = useLocation();
  const sorting = useSorting();
  const open = (id: string, { target }: MouseEvent): void => {
    // The whole row opens the task. Its link and the cell of its checkbox do their own.
    if (target instanceof Element && target.closest('a, .select') === null) {
      navigate(`/tasks/${id}`);
    }
  };
  return (
    <table className="tasks">
      <thead>
        <tr>
          <td>{all}</td>
          {(Object.keys(FIELDS) as Field[]).map((field) => (
            <SortHeader key={field} field={field} sort={sort} sorting={sorting} />
          ))}
          <th scope="col">Holder</th>
        </tr>
      </thead>
      <tbody>
        {tasks.map((task) => (
          <tr
            key={task.id}
            data-task={task.id}
            className={picking.selected.has(task.id) ? 'picked' : undefined}
            onClick={(event) => {
              open(task.id, event);
            }}
          >
            <td className="select">
              <Pick id={task.id} {...picking} />
            </td>
            <td className="muted short">{task.id}</td>
            <td className="subject">
              <Link href={`/tasks/${task.id}`} className="strong">
                {task.title}
              </Link>{' '}
              <TaskMarks task={{ ...task, priority: 'normal', due: null }} />
            </td>
            <td className="short">{PRIORITY_NAMES[task.priority]}</td>
            <td className="short">{task.due !== null && formatDay(task.due)}</td>
            <td className="muted goal">{task.milestone?.name}</td>
            <td className="muted">{task.status.name}</td>
            <td>{task.holder !== null && <ActorIcon actor={task.holder} />}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** The sort and the checkbox for all, above the rows of the phone. */
function PhoneHead({ all }: { all: JSX.Element }): JSX.Element {
  const { by, descending, set } = useSorting();
  return (
    <div className="phone-sort">
      {all}
      <label>
        Sort
        <select
          value={by}
          onChange={({ target }) => {
            set(target.value, false);
          }}
        >
          <option value="">Default</option>
          {Object.entries(FIELDS).map(([field, name]) => (
            <option key={field} value={field}>
              {field === 'project' ? 'Project' : name}
            </option>
          ))}
        </select>
      </label>
      <button
        type="button"
        className="button"
        disabled={by === ''}
        onClick={() => {
          set(by, !descending);
        }}
      >
        {descending ? 'Descending' : 'Ascending'}
      </button>
    </div>
  );
}

function Rows({ tasks, ...picking }: Picking & { tasks: TaskRow[] }): JSX.Element {
  return (
    <ul className="rows">
      {tasks.map((task) => (
        <li key={task.id} data-task={task.id} className="pickable">
          <Pick id={task.id} {...picking} />
          <Link href={`/tasks/${task.id}`} className="row">
            <TaskRowContent task={task} withMilestone />
          </Link>
        </li>
      ))}
    </ul>
  );
}

/** A list of which the server gives the first tasks and the number of all. */
export function ListView({
  tasks,
  total,
  limit,
  sort,
  onMore,
}: {
  tasks: TaskRow[];
  total: number;
  /** How many the page asked for. */
  limit: number;
  sort: ViewSort | null;
  onMore: (limit: number) => void;
}): JSX.Element {
  const isPhone = useIsPhone();
  const [selected, setSelected] = useState(() => new Set<string>());
  const [announced, setAnnounced] = useState('');
  /** Where a range starts. */
  const anchorRef = useRef('');
  const allRef = useRef<HTMLInputElement | null>(null);
  const hadRef = useRef(false);
  const ids = tasks.map(({ id }) => id);
  const chosen = ids.filter((id) => selected.has(id));
  // A task that left the list leaves the selection, and does not come back to it.
  if (chosen.length !== selected.size) {
    setSelected(new Set(chosen));
  }
  // The bar can leave with the control that has the focus.
  useEffect(() => {
    if (hadRef.current && chosen.length === 0 && document.activeElement === document.body) {
      allRef.current?.focus();
    }
    hadRef.current = chosen.length > 0;
  }, [chosen.length]);

  const pick = (id: string, isChecked: boolean, isRange: boolean): void => {
    const from = isRange ? ids.indexOf(anchorRef.current) : -1;
    const to = ids.indexOf(id);
    const range = from === -1 ? [id] : ids.slice(Math.min(from, to), Math.max(from, to) + 1);
    const next = new Set(selected);
    for (const other of range) {
      if (isChecked) {
        next.add(other);
      } else {
        next.delete(other);
      }
    }
    anchorRef.current = id;
    setSelected(next);
  };
  const picking = { selected, pick };
  const all = (
    <PickAll
      tasks={ids.length}
      selected={chosen.length}
      ref={(element) => {
        allRef.current = element;
      }}
      onChange={(isChecked) => {
        setSelected(new Set(isChecked ? ids : []));
      }}
    />
  );
  const bar = chosen.length > 0 && (
    <SelectionBar
      className={isPhone ? 'selection below' : 'selection'}
      tasks={chosen}
      onChange={(changed) => {
        const count = changed === 1 ? '1 task' : `${changed ?? 0} tasks`;
        setAnnounced(changed === null ? '' : `${count} changed`);
      }}
      onClear={() => {
        setSelected(new Set());
      }}
    />
  );
  return (
    <>
      <p className="hidden-text" role="status">
        {announced}
      </p>
      {total === 0 ? (
        <p className="pending muted">No task found.</p>
      ) : (
        <>
          <div className="list-head">
            <p className="muted" role="status">
              {total === 1 ? '1 task' : `${total} tasks`}
            </p>
            {!isPhone && bar}
          </div>
          {isPhone ? (
            <>
              <PhoneHead all={all} />
              <Rows tasks={tasks} {...picking} />
            </>
          ) : (
            <Table tasks={tasks} sort={sort} all={all} {...picking} />
          )}
          {total > tasks.length && limit < MOST_TASKS && (
            <div className="total">
              <button
                type="button"
                className="button"
                onClick={() => {
                  onMore(limit + FIRST_TASKS);
                }}
              >
                Show more
              </button>
            </div>
          )}
          {isPhone && bar}
        </>
      )}
    </>
  );
}
