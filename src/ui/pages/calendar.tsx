// The calendar (SPEC.md, R-037). The server says which days there are, what is on each and what
// the owner can do. This page draws them and sends each move.
import {
  draggable,
  dropTargetForElements,
  monitorForElements,
} from '@atlaskit/pragmatic-drag-and-drop/element/adapter';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import {
  useEffect,
  useEffectEvent,
  useId,
  useRef,
  useState,
  type ComponentProps,
  type JSX,
  type ReactNode,
} from 'react';
import { Link, useLocation, useSearch } from 'wouter';
import type {
  Calendar,
  CalendarDay,
  CalendarEntry,
  CalendarSpan,
  CalendarTime,
} from '../../shared/schemas.ts';
import { ApiError, queries, send } from '../api.ts';
import { followEdge } from '../drag.ts';
import { dayFormat, formatDay, formatHours, TIME_KINDS } from '../format.ts';
import { StatusCircle } from '../icons.tsx';
import { MoveDialog, useMoveFocus, useMoves, type MovedName } from '../move.tsx';
import { useIsPhone } from '../media.ts';
import { DueMark, Field, Pending } from '../parts.tsx';
import { useKeptFocus } from '../kept-focus.ts';
import { PlanHead } from '../plan-head.tsx';
import '../calendar.css';

const SPAN_NAMES: Record<CalendarSpan, string> = { month: 'Month', week: 'Week' };
const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const KIND_NAMES: Record<CalendarEntry['kind'], string> = {
  target: 'Target',
  due: 'Due',
  completed: 'Completed',
};

const formatMonth = dayFormat({ month: 'long', year: 'numeric' });
const FIRST_OF_MONTH = new Intl.DateTimeFormat('en-GB', {
  day: 'numeric',
  month: 'short',
  timeZone: 'UTC',
});

/** The part of the address that says what the calendar shows. */
export function calendarIn(search: string): Record<string, string> {
  const params = new URLSearchParams(search);
  return Object.fromEntries(
    ['span', 'date'].flatMap((name) => {
      const value = params.get(name);
      return value === null ? [] : [[name, value]];
    }),
  );
}

export const nameOfPeriod = ({ span, period }: Calendar): string =>
  span === 'month' ? formatMonth(period.from) : formatDay(period.from, period.to);

/** The month or week before and after, today, and the two layouts. */
export function CalendarLinks({
  calendar,
  children,
}: {
  calendar: Calendar;
  /** The name of the period, where the page has another title. */
  children?: ReactNode;
}): JSX.Element {
  const [path] = useLocation();
  const { date } = calendarIn(useSearch());
  const { span, previous, next } = calendar;
  const to = (other: CalendarSpan, day: string | undefined): string => {
    const search = new URLSearchParams({
      ...(other === 'month' ? {} : { span: other }),
      ...(day === undefined ? {} : { date: day }),
    }).toString();
    return search === '' ? path : `${path}?${search}`;
  };
  return (
    <>
      <div className="period-links" role="group" aria-label="Period">
        {children}
        {previous !== null && (
          <Link href={to(span, previous)} className="button">
            Previous
          </Link>
        )}
        <Link href={to(span, undefined)} className="button">
          Today
        </Link>
        {next !== null && (
          <Link href={to(span, next)} className="button">
            Next
          </Link>
        )}
      </div>
      <div className="segments" role="group" aria-label="Layout">
        {(Object.keys(SPAN_NAMES) as CalendarSpan[]).map((other) => (
          <Link
            key={other}
            href={to(other, date)}
            aria-current={other === span ? 'true' : undefined}
          >
            {SPAN_NAMES[other]}
          </Link>
        ))}
      </div>
    </>
  );
}

/** What the owner can drag: a due date or a target. */
type Movable = Extract<CalendarEntry, { kind: 'due' | 'target' }>;

const isMovable = (entry: CalendarEntry): entry is Movable => entry.actions.includes('move');

const keyOf = (entry: Movable): MovedName =>
  entry.kind === 'target' ? `target-${entry.milestone}` : `due-${entry.task}`;

const nameOf = (entry: Movable): string => (entry.kind === 'target' ? entry.name : entry.task);

/** Milestones can have the same name, also in one project and on one day. */
const numberOf = ({ project, milestone }: { project: string; milestone: number }): string =>
  `${project} #${milestone}`;

interface Move {
  entry: Movable;
  date: string;
}

interface Found {
  entry: Movable;
  day: string;
}

function findEntry({ weeks }: Calendar, key: unknown): Found | undefined {
  for (const day of weeks.flat()) {
    const entry = day?.entries.filter(isMovable).find((other) => keyOf(other) === key);
    if (day !== null && entry !== undefined) {
      return { entry, day: day.date };
    }
  }
  return undefined;
}

/** The entries where the owner put them. */
function place(calendar: Calendar, moves: Map<string, Move>): Calendar {
  if (moves.size === 0) {
    return calendar;
  }
  // Only what the answer has: a move shows nothing that is not there.
  const moved = [...moves].filter(([key]) => findEntry(calendar, key) !== undefined);
  const gone = new Set(moved.map(([key]) => key));
  const onDay = (day: CalendarDay): CalendarDay => {
    const entries = day.entries.filter((entry) => !isMovable(entry) || !gone.has(keyOf(entry)));
    for (const [, { entry, date }] of moved) {
      if (date === day.date) {
        // Before the completed ones, which come last.
        const at = entries.findIndex(({ kind }) => kind === 'completed');
        // How late it is on its new day, only the server says.
        const placed = entry.kind === 'due' ? { ...entry, late: null } : entry;
        entries.splice(at === -1 ? entries.length : at, 0, placed);
      }
    }
    return { ...day, entries };
  };
  const weeks = calendar.weeks.map((week) => week.map((day) => (day === null ? null : onDay(day))));
  return { ...calendar, weeks };
}

const circleOf = (
  entry: Exclude<CalendarEntry, { kind: 'target' }>,
): ComponentProps<typeof StatusCircle>['of'] => {
  if (entry.kind === 'completed') {
    return 'completed';
  }
  return entry.waiting ? 'waiting' : entry.category;
};

function Entry({ entry, onMove }: { entry: CalendarEntry; onMove: () => void }): JSX.Element {
  const [, navigate] = useLocation();
  const kindId = useId();
  const ref = useRef<HTMLLIElement>(null);
  const [isDragged, setIsDragged] = useState(false);
  const movable = isMovable(entry) ? entry : undefined;
  const key = movable === undefined ? undefined : keyOf(movable);
  const href =
    entry.kind === 'target'
      ? `/projects/${entry.project}?milestone=${entry.milestone}`
      : `/tasks/${entry.task}`;
  useEffect(() => {
    const element = ref.current;
    return element === null || key === undefined
      ? undefined
      : draggable({
          element,
          getInitialData: () => ({ entry: key }),
          onDragStart: () => {
            setIsDragged(true);
          },
          onDrop: () => {
            setIsDragged(false);
          },
        });
  }, [key]);
  const classes = [
    'cal-entry',
    entry.kind,
    ...(movable === undefined ? [] : ['movable']),
    ...(isDragged ? ['dragged'] : []),
  ];
  return (
    <li
      ref={ref}
      className={classes.join(' ')}
      onClick={({ target }) => {
        // The whole card opens what it is. Its link and its button do their own.
        if (target instanceof Element && target.closest('a, button') === null) {
          navigate(href);
        }
      }}
    >
      {entry.kind === 'target' ? (
        <span className="cal-mark" aria-hidden="true" />
      ) : (
        <StatusCircle of={circleOf(entry)} />
      )}
      <span className="cal-text">
        {/* The card is what the owner drags, not the link. */}
        <Link href={href} className="cal-name" draggable={false} aria-describedby={kindId}>
          {entry.kind === 'target' ? (
            entry.name
          ) : (
            <>
              <span className="hidden-text">{entry.task} </span>
              {entry.title}
            </>
          )}
        </Link>
        {entry.kind === 'due' && entry.late !== null && (
          <>
            {' '}
            <DueMark task={{ due: null, late: entry.late }} />
          </>
        )}
        <span id={kindId} className="hidden-text">
          {KIND_NAMES[entry.kind]} {entry.project_name}
          {/* Two milestones of a project can have the same name. */}
          {entry.kind === 'target' && ` ${numberOf(entry)}`}
        </span>
      </span>
      {movable !== undefined && (
        <button
          type="button"
          className="move"
          data-move={key}
          aria-label={`Move ${nameOf(movable)}`}
          aria-describedby={kindId}
          onClick={onMove}
        >
          Move
        </button>
      )}
    </li>
  );
}

/** The tracked time of a day, with each project when it is open. Nothing here can be moved. */
function DayTime({ day: { date, time, total } }: { day: CalendarDay }): JSX.Element {
  const { agents, owner, both } = total;
  const apart =
    agents > 0 && owner > 0 ? [`Agents ${formatHours(agents)}`, `You ${formatHours(owner)}`] : [];
  return (
    <details className="cal-time muted">
      <summary
        aria-label={`Time on ${formatDay(date)}: ${[formatHours(both), ...apart].join(', ')}`}
      >
        {formatHours(both)}
      </summary>
      {apart.length > 0 && (
        <p>
          {apart.map((text) => (
            <span key={text}>{text}</span>
          ))}
        </p>
      )}
      <TimeList date={date} time={time} />
    </details>
  );
}

const DAY_KINDS = ['working', 'review', 'timer'] as const;

function TimeList({ date, time }: { date: string; time: CalendarTime[] }): JSX.Element {
  return (
    <ul aria-label={`Time on ${formatDay(date)}`}>
      {time.map(({ key, name, minutes }) => {
        const kinds = DAY_KINDS.filter((kind) => minutes[kind] > 0);
        return (
          <li key={key}>
            <span className="strong">{name}</span>
            {/* Two projects can have the same name. */}
            <span>{key}</span>
            {kinds.map((kind) => (
              <span key={kind}>
                {TIME_KINDS[kind]} {formatHours(minutes[kind])}
              </span>
            ))}
            {kinds.length === 0 && <span>{formatHours(0)}</span>}
          </li>
        );
      })}
    </ul>
  );
}

function Day({
  day,
  calendar,
  onMove,
}: {
  day: CalendarDay;
  calendar: Calendar;
  onMove: (entry: Movable) => void;
}): JSX.Element {
  const { date, entries, time } = day;
  const ref = useRef<HTMLDivElement>(null);
  const [isOver, setIsOver] = useState(false);
  useEffect(() => {
    const element = ref.current;
    if (element === null) {
      return undefined;
    }
    const leave = (): void => {
      setIsOver(false);
    };
    return dropTargetForElements({
      element,
      getData: () => ({ date }),
      onDragEnter: () => {
        setIsOver(true);
      },
      onDragLeave: leave,
      onDrop: leave,
    });
  }, [date]);
  const { today, period } = calendar;
  const isToday = date === today;
  const classes = [
    'cal-day',
    ...(date < period.from || date > period.to ? ['outside'] : []),
    ...(isToday ? ['today'] : []),
    ...(entries.length === 0 && time.length === 0 ? ['empty'] : []),
    ...(isOver ? ['over'] : []),
  ];
  const number = Number(date.slice(8));
  return (
    <div ref={ref} className={classes.join(' ')} data-date={date}>
      <div className="cal-date">
        <span className="cal-number" aria-hidden="true">
          {number === 1 ? FIRST_OF_MONTH.format(new Date(date)) : number}
          {isToday && ' Today'}
        </span>
        {time.length > 0 && <DayTime day={day} />}
      </div>
      <ul
        className="cal-entries"
        aria-label={formatDay(date)}
        aria-current={isToday ? 'date' : undefined}
      >
        {entries.map((entry) => (
          <Entry
            key={
              entry.kind === 'target' ? `target-${entry.milestone}` : `${entry.kind}-${entry.task}`
            }
            entry={entry}
            onMove={() => {
              if (isMovable(entry)) {
                onMove(entry);
              }
            }}
          />
        ))}
      </ul>
    </div>
  );
}

function DateDialog({
  found: { entry, day },
  onMove,
  onClose,
}: {
  found: Found;
  onMove: (date: string) => Promise<Error | null>;
  onClose: () => void;
}): JSX.Element {
  const [date, setDate] = useState(day);
  return (
    <MoveDialog
      name={nameOf(entry)}
      {...(entry.kind === 'target' ? { about: numberOf(entry) } : {})}
      isUnchanged={date === day}
      onMove={async () => onMove(date)}
      onClose={onClose}
    >
      <Field
        label="Date"
        name="date"
        type="date"
        required
        value={date}
        onChange={(event) => {
          setDate(event.target.value);
        }}
      />
    </MoveDialog>
  );
}

export function CalendarView({
  calendar,
  updatedAt,
}: {
  calendar: Calendar;
  /** When the server gave these days. */
  updatedAt: number;
}): JSX.Element {
  const { moves, send: sendMove } = useMoves<MovedName, Move>(
    updatedAt,
    async ({ entry, date }) =>
      send(
        'POST',
        '/api/calendar/move',
        entry.kind === 'target'
          ? { kind: 'target', milestone: entry.milestone, date }
          : { kind: 'due', task: entry.task, date },
      ),
    (key) => key,
  );
  const areaRef = useRef<HTMLElement>(null);
  const isPhone = useIsPhone();
  /** The days as they were when the drag began. A card that leaves the page would end the drag. */
  const [held, setHeld] = useState<Calendar>();
  const [asked, setAsked] = useState<Found>();
  const [announced, setAnnounced] = useState('');
  const [problem, setProblem] = useState('');
  const focusRef = useMoveFocus(areaRef, asked !== undefined);
  const shown = place(held ?? calendar, moves);
  const { span, period } = calendar;
  // The phone hides the days of the month before and after.
  const days = shown.weeks
    .flat()
    .filter((day) => day !== null)
    .filter(({ date }) => !isPhone || (date >= period.from && date <= period.to));
  const isEmpty = days.every(({ entries, time }) => entries.length === 0 && time.length === 0);

  useEffect(() => {
    // On the phone, the page scrolls.
    const area = isPhone ? areaRef.current?.closest('main') : areaRef.current;
    return area === null || area === undefined ? undefined : followEdge(area, { vertical: true });
  }, [isPhone]);

  /** Sends a move, and shows the entry on its new day at once. */
  const move = async (entry: Movable, to: string): Promise<Error | null> => {
    setProblem('');
    setAnnounced('');
    const { error, isDone } = await sendMove(keyOf(entry), { entry, date: to });
    if (isDone) {
      setAnnounced(`${nameOf(entry)} moved to ${formatDay(to)}`);
    }
    return error;
  };

  const drop = useEffectEvent((key: unknown, to: unknown): void => {
    setHeld(undefined);
    // What is gone is not in the answer any more, and the server says so.
    const found =
      findEntry(place(calendar, moves), key) ??
      (held === undefined ? undefined : findEntry(held, key));
    if (typeof to !== 'string' || found === undefined || found.day === to) {
      return;
    }
    void (async () => {
      const error = await move(found.entry, to);
      // The answer of an earlier move must not clear what a later one said.
      if (error !== null) {
        setProblem(error.message);
      }
    })();
  });
  const hold = useEffectEvent((): void => {
    setHeld(place(calendar, moves));
  });
  useEffect(
    () =>
      monitorForElements({
        canMonitor: ({ source }) => typeof source.data['entry'] === 'string',
        onDragStart: () => {
          hold();
        },
        onDrop: ({ source, location }) => {
          drop(source.data['entry'], location.current.dropTargets[0]?.data['date']);
        },
      }),
    [],
  );

  return (
    <>
      {problem !== '' && (
        <p className="cal-problem danger" role="alert">
          {problem}
        </p>
      )}
      <p className="hidden-text" role="status">
        {announced}
      </p>
      {isEmpty && <p className="cal-empty muted">No entries</p>}
      <section ref={areaRef} className="calendar" aria-label="Calendar" tabIndex={0}>
        <div className={`cal-grid by-${span}`}>
          <div className="cal-week cal-weekdays muted" aria-hidden="true">
            {WEEKDAYS.map((name) => (
              <span key={name}>{name}</span>
            ))}
          </div>
          {shown.weeks.map((week, index) => (
            // eslint-disable-next-line @eslint-react/no-array-index-key -- A week is its place.
            <div key={index} className="cal-week">
              {week.map((day, column) =>
                day === null ? (
                  // eslint-disable-next-line @eslint-react/no-array-index-key -- No date is here.
                  <div key={column} className="cal-day outside" />
                ) : (
                  <Day
                    key={day.date}
                    day={day}
                    calendar={shown}
                    onMove={(entry) => {
                      setAsked({ entry, day: day.date });
                    }}
                  />
                ),
              )}
            </div>
          ))}
        </div>
      </section>
      {asked !== undefined && (
        <DateDialog
          found={asked}
          onMove={async (to) => {
            focusRef.current = keyOf(asked.entry);
            return move(asked.entry, to);
          }}
          onClose={() => {
            focusRef.current = keyOf(asked.entry);
            setAsked(undefined);
          }}
        />
      )}
    </>
  );
}

export function CalendarPage(): JSX.Element {
  const search = useSearch();
  const [path] = useLocation();
  const { data, error, dataUpdatedAt } = useQuery({
    ...queries.calendar(search),
    // The days of before stay until the ones that were asked for are there.
    placeholderData: keepPreviousData,
  });
  const { headingRef, onFocus } = useKeptFocus();
  const isRefused = error instanceof ApiError && error.status === 400;
  const shown = isRefused ? undefined : data;
  return (
    <div className="plan" onFocus={onFocus}>
      <PlanHead
        layout="calendar"
        headingRef={headingRef}
        {...(shown === undefined ? {} : { title: nameOfPeriod(shown), error })}
      >
        {shown !== undefined && <CalendarLinks calendar={shown} />}
      </PlanHead>
      {shown === undefined ? (
        <>
          <Pending error={error} />
          {isRefused && (
            <Link href={path} className="button">
              Today
            </Link>
          )}
        </>
      ) : (
        <CalendarView calendar={shown} updatedAt={dataUpdatedAt} />
      )}
    </div>
  );
}
