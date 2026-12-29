// The list layout of a search and of a view (SPEC.md, R-036): a table on the desktop, rows on the
// phone. The server sorts, and the address keeps the sort. The owner selects tasks here.
import { useRef, type JSX, type MouseEvent } from 'react';
import { Link, useLocation, useSearch } from 'wouter';
import type { ListGroup, TaskRow, ViewSort } from '../shared/schemas.ts';
import { useIsPhone } from './media.ts';
import { ActorIcon, DueMark, PriorityMark, TaskMarks, TaskRowContent } from './parts.tsx';
import { Pick, useSelection, type Picking } from './selection.tsx';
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

/** The tasks of one group, or all of a list without groups. */
interface Part {
  group: ListGroup | null;
  tasks: TaskRow[];
}

/** The groups are one after the other. The last one can have more tasks than the list. */
function partsOf(tasks: TaskRow[], groups: ListGroup[] | null): Part[] {
  if (groups === null) {
    return [{ group: null, tasks }];
  }
  let start = 0;
  return groups
    .map((group) => {
      const part = { group, tasks: tasks.slice(start, start + group.total) };
      start += group.total;
      return part;
    })
    .filter((part) => part.tasks.length > 0);
}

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
  parts,
  sort,
  all,
  ...picking
}: Picking & { parts: Part[]; sort: ViewSort | null; all: JSX.Element }): JSX.Element {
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
      {parts.map(({ group, tasks }) => (
        <tbody key={group?.column ?? ''}>
          {group !== null && (
            <tr className="group">
              <th scope="rowgroup" colSpan={Object.keys(FIELDS).length + 2}>
                {group.name} <span className="muted">{group.total}</span>
              </th>
            </tr>
          )}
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
                <TaskMarks task={{ ...task, priority: 'normal', due: null, late: null }} />
              </td>
              <td className="short">
                <PriorityMark priority={task.priority} />
              </td>
              <td className="short">
                <DueMark task={task} isNamed />
              </td>
              <td className="muted goal">{task.milestone?.name}</td>
              <td className="muted">{task.status.name}</td>
              <td>{task.holder !== null && <ActorIcon actor={task.holder} />}</td>
            </tr>
          ))}
        </tbody>
      ))}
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

function Rows({ part, ...picking }: Picking & { part: Part }): JSX.Element {
  const { group, tasks } = part;
  const list = (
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
  return group === null ? (
    list
  ) : (
    <section aria-label={group.name}>
      <h2 className="group">
        {group.name} <span className="muted">{group.total}</span>
      </h2>
      {list}
    </section>
  );
}

/** A list of which the server gives the first tasks and the number of all. */
export function ListView({
  tasks,
  groups,
  total,
  sort,
  onMore,
}: {
  tasks: TaskRow[];
  groups: ListGroup[] | null;
  total: number;
  sort: ViewSort | null;
  onMore: () => void;
}): JSX.Element {
  const isPhone = useIsPhone();
  const allRef = useRef<HTMLInputElement | null>(null);
  const ids = tasks.map(({ id }) => id);
  const parts = partsOf(tasks, groups);
  const { chosen, setSelected, announced, picking, bar, moveDialog } = useSelection(ids, {
    className: isPhone ? 'selection below' : 'selection',
    onEmpty: () => {
      allRef.current?.focus();
    },
  });
  const all = (
    <PickAll
      tasks={ids.length}
      selected={chosen.length}
      ref={(element) => {
        allRef.current = element;
      }}
      onChange={(isChecked) => {
        setSelected(isChecked ? ids : []);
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
              {parts.map((part) => (
                <Rows key={part.group?.column ?? ''} part={part} {...picking} />
              ))}
            </>
          ) : (
            <Table parts={parts} sort={sort} all={all} {...picking} />
          )}
          {total > tasks.length && (
            <div className="total">
              <button type="button" className="button" onClick={onMore}>
                Show more
              </button>
            </div>
          )}
          {isPhone && bar}
        </>
      )}
      {moveDialog}
    </>
  );
}
