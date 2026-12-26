// The roadmap (SPEC.md, R-039). The server says which milestones there are, the days of the time
// line and what the owner can do. This page draws them and sends each move.
import { combine } from '@atlaskit/pragmatic-drag-and-drop/combine';
import {
  draggable,
  dropTargetForElements,
  monitorForElements,
} from '@atlaskit/pragmatic-drag-and-drop/element/adapter';
import { useMutation, useQuery } from '@tanstack/react-query';
import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState, type JSX } from 'react';
import { Link, useLocation, useSearch } from 'wouter';
import type { Horizon, Roadmap, RoadmapMilestone } from '../../shared/schemas.ts';
import { queries, send } from '../api.ts';
import { followEdge } from '../drag.ts';
import { formatDay, HORIZON_NAMES, milestoneWhen } from '../format.ts';
import { Field, FormEnd, Pending } from '../parts.tsx';
import '../roadmap.css';

type Scale = 'month' | 'quarter';
/** The width of a day. */
const DAY_WIDTH: Record<Scale, number> = { month: 5, quarter: 1.7 };
const SCALE_NAMES: Record<Scale, string> = { month: 'Month', quarter: 'Quarter' };
/** The width of a milestone on the time line, as in the styles, and the space after it. */
const CARD = 208;
/** Where today is when the roadmap opens, from the left. */
const BEFORE_TODAY = 40;
const DAY = 24 * 60 * 60 * 1000;
const LAST_DAY = Date.parse('9999-12-31');
const HORIZONS = Object.keys(HORIZON_NAMES) as Horizon[];

const MONTH = new Intl.DateTimeFormat('en-GB', {
  month: 'short',
  year: 'numeric',
  timeZone: 'UTC',
});

/** The address keeps the scale. */
function useScale(): Scale {
  return new URLSearchParams(useSearch()).get('scale') === 'quarter' ? 'quarter' : 'month';
}

export function ScaleLinks(): JSX.Element {
  const scale = useScale();
  const [path] = useLocation();
  return (
    <div className="scales" role="group" aria-label="Scale">
      {(Object.keys(SCALE_NAMES) as Scale[]).map((other) => (
        <Link
          key={other}
          href={other === 'month' ? path : `${path}?scale=${other}`}
          className="button"
          aria-current={other === scale ? 'true' : undefined}
        >
          {SCALE_NAMES[other]}
        </Link>
      ))}
    </div>
  );
}

/** When a milestone is: a day, or one of Now, Next and Later. */
type When = { target: string } | { horizon: Horizon };

const nameOf = (when: When): string =>
  'target' in when ? formatDay(when.target) : HORIZON_NAMES[when.horizon];

const isSame = (milestone: RoadmapMilestone, when: When): boolean =>
  'target' in when ? when.target === milestone.target : when.horizon === milestone.horizon;

/** A milestone that is shown in its new place before the server has said it. */
interface Placed {
  when: When;
  /**
   * Set when the request is done: the time of the roadmap before its answer. A newer one says where
   * the milestone is.
   */
  until?: number;
}

const byTarget = (one: RoadmapMilestone, other: RoadmapMilestone): number =>
  (one.target ?? '9999-99-99').localeCompare(other.target ?? '9999-99-99');

/** The milestones where the owner put them. */
function place(roadmap: Roadmap, moves: Map<number, Placed>): Roadmap {
  if (moves.size === 0) {
    return roadmap;
  }
  const rows = roadmap.rows.map(({ project, milestones }) => ({
    project,
    milestones: milestones
      .map((milestone) => {
        const moved = moves.get(milestone.milestone);
        return moved === undefined
          ? milestone
          : { ...milestone, target: null, horizon: null, ...moved.when };
      })
      .toSorted(byTarget),
  }));
  return { ...roadmap, rows };
}

/** The lane of each milestone of the time line, so that none lies over another one. */
function lanesOf(starts: number[]): number[] {
  const ends: number[] = [];
  return starts.map((start) => {
    const free = ends.findIndex((end) => end <= start);
    const lane = free === -1 ? ends.length : free;
    ends[lane] = start + CARD;
    return lane;
  });
}

function Milestone({
  project,
  milestone,
  style,
  onMove,
}: {
  project: string;
  milestone: RoadmapMilestone;
  style?: { gridRow: number; marginLeft: number };
  onMove: () => void;
}): JSX.Element {
  const [, navigate] = useLocation();
  const ref = useRef<HTMLLIElement>(null);
  const [isDragged, setIsDragged] = useState(false);
  const { name, state, progress, actions } = milestone;
  const number = milestone.milestone;
  const canMove = actions.includes('move');
  const href = `/projects/${project}#milestone-${number}`;
  useEffect(() => {
    const element = ref.current;
    return element === null || !canMove
      ? undefined
      : draggable({
          element,
          getInitialData: () => ({ milestone: number, project }),
          onDragStart: () => {
            setIsDragged(true);
          },
          onDrop: () => {
            setIsDragged(false);
          },
        });
  }, [number, project, canMove]);
  return (
    <li
      ref={ref}
      className={`goal-card${isDragged ? ' dragged' : ''}`}
      {...(style === undefined ? {} : { style })}
      onClick={({ target }) => {
        // The whole card opens the milestone. Its link and its button do their own.
        if (target instanceof Element && target.closest('a, button') === null) {
          navigate(href);
        }
      }}
    >
      {/* The card is what the owner drags, not the link. */}
      <Link href={href} className="goal-name" draggable={false}>
        {name}
      </Link>
      <span className="goal-facts muted">
        <span>{state === 'reached' ? 'Reached' : 'Open'}</span>
        <span>{milestoneWhen(milestone)}</span>
        <span>
          {progress.completed} of {progress.total}
        </span>
      </span>
      {canMove && (
        <button
          type="button"
          className="goal-move"
          data-move={number}
          aria-label={`Move ${name}`}
          onClick={onMove}
        >
          <svg viewBox="0 0 16 16" aria-hidden="true">
            <path d="M2 5h11m-3-3 3 3-3 3M14 11H3m3-3-3 3 3 3" />
          </svg>
        </button>
      )}
    </li>
  );
}

/** A place where a milestone of one project can be dropped: a group, or its time line. */
function Target({
  project,
  horizon,
  className,
  label,
  children,
}: {
  project: string;
  /** Without it, the time line. */
  horizon?: Horizon;
  className: string;
  label: string;
  children: JSX.Element[];
}): JSX.Element {
  const ref = useRef<HTMLUListElement>(null);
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
      // A drag never changes the project.
      canDrop: ({ source }) => source.data['project'] === project,
      getData: () => ({ horizon }),
      onDragEnter: () => {
        setIsOver(true);
      },
      onDragLeave: leave,
      onDrop: leave,
    });
  }, [project, horizon]);
  return (
    <ul ref={ref} className={`${className}${isOver ? ' over' : ''}`} aria-label={label}>
      {children}
    </ul>
  );
}

/** A move in the dialog, the way without dragging. */
function MoveDialog({
  milestone,
  onMove,
  onClose,
}: {
  milestone: RoadmapMilestone;
  /** The answer says what went wrong. */
  onMove: (when: When) => Promise<Error | null>;
  onClose: () => void;
}): JSX.Element {
  const ref = useRef<HTMLDialogElement>(null);
  const [horizon, setHorizon] = useState<string>(milestone.horizon ?? '');
  const [target, setTarget] = useState(milestone.target ?? '');
  const [error, setError] = useState<Error | null>(null);
  const [isPending, setIsPending] = useState(false);
  useEffect(() => {
    if (ref.current?.open === false) {
      ref.current.showModal();
    }
  }, []);
  const close = (): void => {
    ref.current?.close();
  };
  const save = async (): Promise<void> => {
    const when: When = horizon === '' ? { target } : { horizon: horizon as Horizon };
    if (isSame(milestone, when)) {
      close();
      return;
    }
    setIsPending(true);
    const problem = await onMove(when);
    setError(problem);
    setIsPending(false);
    if (problem === null) {
      close();
    }
  };
  const title = `Move ${milestone.name}`;
  return (
    <dialog ref={ref} aria-label={title} onClose={onClose}>
      <h2>{title}</h2>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          void save();
        }}
      >
        <div className="pair">
          <Field label="When" name="horizon">
            {/* The label around it holds the options too, so the name is given. */}
            <select
              aria-label="When"
              name="horizon"
              value={horizon}
              onChange={(event) => {
                setHorizon(event.target.value);
              }}
            >
              <option value="">Target date</option>
              {HORIZONS.map((other) => (
                <option key={other} value={other}>
                  {HORIZON_NAMES[other]}
                </option>
              ))}
            </select>
          </Field>
          {horizon === '' && (
            <Field
              label="Target date"
              name="target"
              type="date"
              value={target}
              onChange={(event) => {
                setTarget(event.target.value);
              }}
            />
          )}
        </div>
        <FormEnd label="Save" error={error} isPending={isPending} onCancel={close} />
      </form>
    </dialog>
  );
}

/** The days of the time line, and where each one is on it. */
interface Line {
  from: number;
  /** The width of a day. */
  day: number;
  width: number;
}

const xOf = ({ from, day }: Line, date: string): number => ((Date.parse(date) - from) / DAY) * day;

/** The day at a place of the time line. */
function dayAt({ from, day, width }: Line, x: number): string {
  const inside = Math.min(Math.max(x, 0), width - 1);
  const at = Math.min(from + Math.floor(inside / day) * DAY, LAST_DAY);
  return new Date(at).toISOString().slice(0, 10);
}

/** The first days of the months, or of the quarters, between two places. */
function ticksOf(line: Line, scale: Scale, left: number, right: number): [string, string][] {
  const step = scale === 'month' ? 1 : 3;
  const first = new Date(dayAt(line, left));
  first.setUTCDate(1);
  first.setUTCMonth(first.getUTCMonth() - (first.getUTCMonth() % step));
  const ticks: [string, string][] = [];
  for (const date = first; xOf(line, date.toISOString().slice(0, 10)) < right;) {
    const day = date.toISOString().slice(0, 10);
    // The year 10000 has no date.
    if (day.length !== 10 || day.startsWith('+')) {
      break;
    }
    const quarter = `Q${Math.floor(date.getUTCMonth() / 3) + 1} ${date.getUTCFullYear()}`;
    ticks.push([day, scale === 'month' ? MONTH.format(date) : quarter]);
    date.setUTCMonth(date.getUTCMonth() + step);
  }
  return ticks;
}

/** The part of the time line that is in view. */
interface Seen {
  left: number;
  width: number;
}

export function RoadmapView({
  roadmap,
  updatedAt,
}: {
  roadmap: Roadmap;
  /** When the server gave this roadmap. */
  updatedAt: number;
}): JSX.Element {
  const scale = useScale();
  const { mutateAsync } = useMutation({
    mutationFn: async ({ project, milestone, when }: Move) => {
      await send('PATCH', `/api/projects/${project}/milestones/${milestone}`, when);
      // Before the page loads the roadmap again, which is a part of the mutation.
      return updatedRef.current;
    },
  });
  const areaRef = useRef<HTMLElement>(null);
  const [placed, setPlaced] = useState(() => new Map<number, Placed>());
  /** The roadmap as it was when the drag began. A card that leaves the page would end the drag. */
  const [held, setHeld] = useState<Roadmap>();
  const [asked, setAsked] = useState<{ project: string; milestone: RoadmapMilestone }>();
  const [dropDay, setDropDay] = useState<{ project: string; day: string }>();
  const [seen, setSeen] = useState<Seen>({ left: 0, width: window.innerWidth });
  const [announced, setAnnounced] = useState('');
  const [problem, setProblem] = useState('');
  const focusRef = useRef<number>(undefined);
  /** The last move of each milestone. Only it says how it ended. */
  const lastRef = useRef(new Map<number, Placed>());
  const updatedRef = useRef(updatedAt);
  useEffect(() => {
    updatedRef.current = updatedAt;
  }, [updatedAt]);

  const moves = new Map(
    [...placed].filter(([, { until }]) => until === undefined || updatedAt <= until),
  );
  const shown = place(held ?? roadmap, moves);
  const { range, today, rows } = shown;
  const day = DAY_WIDTH[scale];
  const from = Date.parse(range.from);
  const days = (Date.parse(range.to) - from) / DAY + 1;
  // Also in a wide area, today is at the left, and each place in view is a day.
  const atToday = ((Date.parse(today) - from) / DAY) * day - BEFORE_TODAY;
  const line: Line = { from, day, width: Math.max(days * day, atToday + seen.width) };
  // Room for the last card, also at the last day that there is.
  const targets = rows.flatMap(({ milestones }) =>
    milestones.flatMap(({ target }) => target ?? []),
  );
  const width = Math.max(line.width, ...targets.map((target) => xOf(line, target) + CARD));

  // It opens at today. A new first day moves nothing that the owner looks at.
  const shownRef = useRef<{ scale: Scale; from: number }>(undefined);
  const isEmpty = rows.length === 0;
  useLayoutEffect(() => {
    const area = areaRef.current;
    if (area === null) {
      shownRef.current = undefined;
      return;
    }
    const before = shownRef.current;
    if (before?.scale !== scale) {
      area.scrollLeft = ((Date.parse(today) - from) / DAY) * day - BEFORE_TODAY;
    } else if (before.from !== from) {
      area.scrollLeft += ((before.from - from) / DAY) * day;
    }
    shownRef.current = { scale, from };
    setSeen({ left: area.scrollLeft, width: area.clientWidth });
  }, [scale, from, day, today, isEmpty]);

  useEffect(() => {
    const area = areaRef.current;
    if (area === null) {
      return undefined;
    }
    const measure = (): void => {
      setSeen({ left: area.scrollLeft, width: area.clientWidth });
    };
    area.addEventListener('scroll', measure, { passive: true });
    window.addEventListener('resize', measure);
    return combine(followEdge(area, { vertical: true }), () => {
      area.removeEventListener('scroll', measure);
      window.removeEventListener('resize', measure);
    });
  }, [isEmpty]);

  // The focus goes where the milestone went.
  useEffect(() => {
    const number = focusRef.current;
    // A modal dialog keeps the focus inside, so this waits until it is closed.
    if (number === undefined || asked !== undefined) {
      return;
    }
    const button = areaRef.current?.querySelector<HTMLElement>(`[data-move="${number}"]`);
    if (button !== null && button !== undefined) {
      button.focus();
      focusRef.current = undefined;
    }
  });

  /** Sends a move, and shows the milestone in its new place at once. */
  const move = async (
    project: string,
    { milestone, name }: RoadmapMilestone,
    when: When,
  ): Promise<Error | null> => {
    setProblem('');
    setAnnounced('');
    const own: Placed = { when };
    // A later move of the same milestone has its place, whichever answer comes first.
    const settle = (next?: Placed): void => {
      setPlaced((old) => {
        if (old.get(milestone) !== own) {
          return old;
        }
        const others = [...old].filter(([other]) => other !== milestone);
        return new Map(next === undefined ? others : [...others, [milestone, next]]);
      });
    };
    lastRef.current.set(milestone, own);
    const isLast = (): boolean => lastRef.current.get(milestone) === own;
    setPlaced((old) => new Map(old).set(milestone, own));
    try {
      settle({ when, until: await mutateAsync({ project, milestone, when }) });
    } catch (error) {
      settle();
      if (!isLast()) {
        return null;
      }
      return error instanceof Error ? error : new Error('Docket does not answer.');
    }
    if (isLast()) {
      setAnnounced(`${name} moved to ${nameOf(when)}`);
    }
    return null;
  };

  const find = (number: unknown): { project: string; milestone: RoadmapMilestone } | undefined => {
    for (const { project, milestones } of place(roadmap, moves).rows) {
      const milestone = milestones.find((other) => other.milestone === number);
      if (milestone !== undefined) {
        return { project: project.key, milestone };
      }
    }
    return undefined;
  };

  /** Where the pointer is now: a group, or a day of the time line. */
  const under = (
    target: { element: Element; data: Record<string | symbol, unknown> } | undefined,
    clientX: number,
  ): When | undefined => {
    if (target === undefined) {
      return undefined;
    }
    const horizon = target.data['horizon'] as Horizon | undefined;
    return horizon === undefined
      ? { target: dayAt(line, clientX - target.element.getBoundingClientRect().left) }
      : { horizon };
  };

  const drag = useEffectEvent(
    (number: unknown, target: Parameters<typeof under>[0], clientX: number): void => {
      const when = under(target, clientX);
      const found = find(number);
      setDropDay(
        found === undefined || when === undefined || !('target' in when)
          ? undefined
          : { project: found.project, day: when.target },
      );
    },
  );
  const drop = useEffectEvent(
    (number: unknown, target: Parameters<typeof under>[0], clientX: number): void => {
      setDropDay(undefined);
      setHeld(undefined);
      const when = under(target, clientX);
      const found = find(number);
      // A milestone that is gone is not in the answer any more, and the server says so.
      const milestone =
        found ??
        (held?.rows ?? [])
          .flatMap(({ project, milestones }) =>
            milestones.map((other) => ({ project: project.key, milestone: other })),
          )
          .find(({ milestone: other }) => other.milestone === number);
      if (when === undefined || milestone === undefined || isSame(milestone.milestone, when)) {
        return;
      }
      void (async () => {
        const error = await move(milestone.project, milestone.milestone, when);
        if (error !== null) {
          setProblem(error.message);
        }
      })();
    },
  );
  const hold = useEffectEvent((): void => {
    setHeld(roadmap);
  });
  useEffect(
    () =>
      monitorForElements({
        canMonitor: ({ source }) => typeof source.data['milestone'] === 'number',
        onDragStart: () => {
          hold();
        },
        onDrag: ({ source, location }) => {
          const { dropTargets, input } = location.current;
          drag(source.data['milestone'], dropTargets[0], input.clientX);
        },
        onDrop: ({ source, location }) => {
          const { dropTargets, input } = location.current;
          drop(source.data['milestone'], dropTargets[0], input.clientX);
        },
      }),
    [],
  );

  const card = (
    project: string,
    milestone: RoadmapMilestone,
    style?: { gridRow: number; marginLeft: number },
  ): JSX.Element => (
    <Milestone
      key={milestone.milestone}
      project={project}
      milestone={milestone}
      {...(style === undefined ? {} : { style })}
      onMove={() => {
        setAsked({ project, milestone });
      }}
    />
  );
  const todayAt = xOf(line, today);
  return (
    <>
      {problem !== '' && (
        <p className="roadmap-problem danger" role="alert">
          {problem}
        </p>
      )}
      <p className="hidden-text" role="status">
        {announced}
      </p>
      {isEmpty ? (
        <p className="pending muted">No projects</p>
      ) : (
        <section ref={areaRef} className="roadmap" aria-label="Roadmap" tabIndex={0}>
          <div className="roadmap-canvas" style={{ width }}>
            <div className="axis">
              {ticksOf(line, scale, seen.left - seen.width, seen.left + 2 * seen.width).map(
                ([date, label]) => (
                  <span key={date} data-tick={date} style={{ left: xOf(line, date) }}>
                    {label}
                  </span>
                ),
              )}
              <span className="today" data-today={today} style={{ left: todayAt }}>
                Today
              </span>
            </div>
            {rows.map(({ project: { key, name }, milestones }) => {
              if (milestones.length === 0) {
                return (
                  <section key={key} className="road unplanned" aria-label={name}>
                    <h2>{name}</h2>
                    <p className="muted">No milestones</p>
                  </section>
                );
              }
              const dated = milestones.filter(({ target }) => target !== null);
              const starts = dated.map(({ target }) => xOf(line, target ?? today));
              const lanes = lanesOf(starts);
              return (
                <section key={key} className="road" aria-label={name}>
                  <h2>{name}</h2>
                  <div className="horizons">
                    {HORIZONS.map((horizon) => (
                      <div key={horizon}>
                        <h3 aria-hidden="true">{HORIZON_NAMES[horizon]}</h3>
                        <Target
                          project={key}
                          horizon={horizon}
                          className="horizon"
                          label={HORIZON_NAMES[horizon]}
                        >
                          {milestones
                            .filter((milestone) => milestone.horizon === horizon)
                            .map((milestone) => card(key, milestone))}
                        </Target>
                      </div>
                    ))}
                  </div>
                  <div className="road-line">
                    <span className="today-line" style={{ left: todayAt }} />
                    <Target project={key} className="dated" label="Time line">
                      {dated.map((milestone, index) =>
                        card(key, milestone, {
                          gridRow: (lanes[index] ?? 0) + 1,
                          marginLeft: starts[index] ?? 0,
                        }),
                      )}
                    </Target>
                    {dropDay?.project === key && (
                      <output
                        className="drop-day"
                        aria-label="Drop date"
                        style={{ left: xOf(line, dropDay.day) }}
                      >
                        {formatDay(dropDay.day)}
                      </output>
                    )}
                  </div>
                </section>
              );
            })}
          </div>
        </section>
      )}
      {asked !== undefined && (
        <MoveDialog
          milestone={asked.milestone}
          onMove={async (when) => {
            focusRef.current = asked.milestone.milestone;
            return move(asked.project, asked.milestone, when);
          }}
          onClose={() => {
            focusRef.current = asked.milestone.milestone;
            setAsked(undefined);
          }}
        />
      )}
    </>
  );
}

/** A move as the owner makes it. */
interface Move {
  project: string;
  milestone: number;
  when: When;
}

export function RoadmapPage(): JSX.Element {
  const { data, error, dataUpdatedAt } = useQuery(queries.roadmap);
  return (
    <>
      <title>Roadmap · Docket</title>
      <header className="top">
        <h1>Roadmap</h1>
        <span className="space" />
        <ScaleLinks />
      </header>
      {data === undefined ? (
        <Pending error={error} />
      ) : (
        <RoadmapView roadmap={data} updatedAt={dataUpdatedAt} />
      )}
    </>
  );
}
