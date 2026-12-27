// The roadmap (SPEC.md, R-039). The server says which milestones there are, the days of the time
// line and what the owner can do. This page draws them and sends each move.
import { combine } from '@atlaskit/pragmatic-drag-and-drop/combine';
import {
  draggable,
  dropTargetForElements,
  monitorForElements,
} from '@atlaskit/pragmatic-drag-and-drop/element/adapter';
import { useQuery } from '@tanstack/react-query';
import {
  useCallback,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
  type JSX,
  type ReactNode,
} from 'react';
import { Link, useLocation, useSearch } from 'wouter';
import type { Horizon, Roadmap, RoadmapMilestone } from '../../shared/schemas.ts';
import { queries, send } from '../api.ts';
import { followEdge } from '../drag.ts';
import { formatDay, HORIZON_NAMES } from '../format.ts';
import { Icon } from '../icons.tsx';
import { NewMilestone } from '../milestones.tsx';
import { MoveDialog, useMoveFocus, useMoves } from '../move.tsx';
import { useIsNarrow } from '../nav.tsx';
import { Field, Pending } from '../parts.tsx';
import { PlanHead } from '../plan-head.tsx';
import '../roadmap.css';

type Scale = 'month' | 'quarter';
/** The width of a day. */
const DAY_WIDTH: Record<Scale, number> = { month: 5, quarter: 1.7 };
const SCALE_NAMES: Record<Scale, string> = { month: 'Months', quarter: 'Quarters' };
/** The width of a milestone on the time line, as in the styles, and the space after it. */
const CARD = 208;
/** Where today is when the roadmap opens, from the left. */
const BEFORE_TODAY = 56;
/** The widths beside the time line, as in the styles: the names, and Now, Next and Later. */
const NAMES = 148;
const GROUPS = 3 * 152;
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
    <div className="chips few" role="group" aria-label="Scale">
      {(Object.keys(SCALE_NAMES) as Scale[]).map((other) => (
        <Link
          key={other}
          href={other === 'month' ? path : `${path}?scale=${other}`}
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

const byTarget = (one: RoadmapMilestone, other: RoadmapMilestone): number =>
  (one.target ?? '9999-99-99').localeCompare(other.target ?? '9999-99-99');

/** The milestones where the owner put them. */
function place(roadmap: Roadmap, moves: Map<number, Move>): Roadmap {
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

/** How much of a milestone is completed. The words next to it say the same. */
function Ring({ completed, total }: RoadmapMilestone['progress']): JSX.Element {
  const share = total === 0 ? 0 : (completed / total) * 100;
  return (
    <svg className="ring" viewBox="0 0 24 24" aria-hidden="true">
      <circle cx="12" cy="12" r="9" />
      {share > 0 && (
        <circle cx="12" cy="12" r="9" pathLength="100" strokeDasharray={`${share} 100`} />
      )}
    </svg>
  );
}

function Milestone({
  project,
  milestone,
  label,
  style,
  canDrag,
  onMove,
}: {
  project: string;
  milestone: RoadmapMilestone;
  /** The month or the quarter, in the list without a time line. */
  label?: string | undefined;
  style?: { gridRow: number; marginLeft: number } | undefined;
  canDrag: boolean;
  onMove: () => void;
}): JSX.Element {
  const [, navigate] = useLocation();
  const ref = useRef<HTMLLIElement>(null);
  const [isDragged, setIsDragged] = useState(false);
  const { name, state, target, progress, actions } = milestone;
  const number = milestone.milestone;
  const canMove = actions.includes('move');
  const isDraggable = canMove && canDrag;
  const href = `/projects/${project}#milestone-${number}`;
  useEffect(() => {
    const element = ref.current;
    return element === null || !isDraggable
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
  }, [number, project, isDraggable]);
  return (
    <li
      ref={ref}
      className={`goal-card${isDraggable ? ' movable' : ''}${isDragged ? ' dragged' : ''}`}
      {...(style === undefined ? {} : { style })}
      onClick={({ target: clicked }) => {
        // The whole card opens the milestone. Its link and its button do their own.
        if (clicked instanceof Element && clicked.closest('a, button') === null) {
          navigate(href);
        }
      }}
    >
      {label !== undefined && (
        <span className="goal-label muted" aria-hidden="true">
          {label}
        </span>
      )}
      <Ring {...progress} />
      {/* The card is what the owner drags, not the link. */}
      <Link href={href} className="goal-name" draggable={false}>
        {name}
      </Link>
      <span className="goal-facts muted">
        {state === 'reached' && (
          <span className="reached">
            <Icon name="check" />
            Reached
          </span>
        )}
        {target !== null && <span>{formatDay(target)}</span>}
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
          <Icon name="move" />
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
  children: ReactNode;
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

/** Where a milestone goes, in the dialog. */
function WhenDialog({
  milestone,
  onMove,
  onClose,
}: {
  milestone: RoadmapMilestone;
  onMove: (when: When) => Promise<Error | null>;
  onClose: () => void;
}): JSX.Element {
  const [horizon, setHorizon] = useState<string>(milestone.horizon ?? '');
  const [target, setTarget] = useState(milestone.target ?? '');
  const when: When = horizon === '' ? { target } : { horizon: horizon as Horizon };
  return (
    <MoveDialog
      name={milestone.name}
      isUnchanged={isSame(milestone, when)}
      onMove={async () => onMove(when)}
      onClose={onClose}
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
    </MoveDialog>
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

/** The month or the quarter of a day. */
function nameOfTick(day: string, scale: Scale): string {
  const date = new Date(day);
  return scale === 'month'
    ? MONTH.format(date)
    : `Q${Math.floor(date.getUTCMonth() / 3) + 1} ${date.getUTCFullYear()}`;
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
    ticks.push([day, nameOfTick(day, scale)]);
    date.setUTCMonth(date.getUTCMonth() + step);
  }
  return ticks;
}

/** What the list of a project has, in its order: those with a date, then the groups. */
const PARTS = [null, ...HORIZONS];

function ProjectName({ project }: { project: Roadmap['rows'][number]['project'] }): JSX.Element {
  return (
    <h2>
      <Link href={`/projects/${project.key}`}>
        <span className="dot" />
        <span>{project.name}</span>
      </Link>
    </h2>
  );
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
  /** Without room for a time line, the milestones of a project are a list. */
  const isNarrow = useIsNarrow();
  const { moves, send: sendMove } = useMoves<number, Move>(
    updatedAt,
    async ({ project, milestone, when }) =>
      send('PATCH', `/api/projects/${project}/milestones/${milestone}`, when),
    (milestone) => `target-${milestone}`,
  );
  const areaRef = useRef<HTMLElement>(null);
  /** The roadmap as it was when the drag began. A card that leaves the page would end the drag. */
  const [held, setHeld] = useState<Roadmap>();
  const [asked, setAsked] = useState<{ project: string; milestone: RoadmapMilestone }>();
  const [dropDay, setDropDay] = useState<{ project: string; day: string }>();
  const [seen, setSeen] = useState<Seen>({ left: 0, width: window.innerWidth });
  /** The part of the time line between the names and the groups. */
  const measure = useCallback((area: HTMLElement): void => {
    setSeen({ left: area.scrollLeft, width: Math.max(area.clientWidth - NAMES - GROUPS, 0) });
  }, []);
  const [announced, setAnnounced] = useState('');
  const [problem, setProblem] = useState('');
  const focusRef = useMoveFocus(areaRef, asked !== undefined);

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
    if (area === null || isNarrow) {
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
    measure(area);
  }, [scale, from, day, today, isEmpty, isNarrow, measure]);

  useEffect(() => {
    const area = areaRef.current;
    if (area === null || isNarrow) {
      return undefined;
    }
    const update = (): void => {
      measure(area);
    };
    area.addEventListener('scroll', update, { passive: true });
    window.addEventListener('resize', update);
    return combine(followEdge(area, { vertical: true }), () => {
      area.removeEventListener('scroll', update);
      window.removeEventListener('resize', update);
    });
  }, [isEmpty, isNarrow, measure]);

  /** Sends a move, and shows the milestone in its new place at once. */
  const move = async (
    project: string,
    { milestone, name }: RoadmapMilestone,
    when: When,
  ): Promise<Error | null> => {
    setProblem('');
    setAnnounced('');
    const { error, isDone } = await sendMove(milestone, { project, milestone, when });
    if (isDone) {
      setAnnounced(`${name} moved to ${nameOf(when)}`);
    }
    return error;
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
    more: { label?: string | undefined; style?: { gridRow: number; marginLeft: number } } = {},
  ): JSX.Element => (
    <Milestone
      key={milestone.milestone}
      project={project}
      milestone={milestone}
      canDrag={!isNarrow}
      {...more}
      onMove={() => {
        setAsked({ project, milestone });
      }}
    />
  );
  const todayAt = xOf(line, today);
  const ticks = isNarrow
    ? []
    : ticksOf(line, scale, seen.left - seen.width, seen.left + 2 * seen.width);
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
        <section
          ref={areaRef}
          className={`roadmap${isNarrow ? ' stacked' : ''}`}
          aria-label="Roadmap"
          tabIndex={isNarrow ? -1 : 0}
        >
          {isNarrow ? (
            rows.map(({ project, milestones }) => (
              <section
                key={project.key}
                className="road"
                aria-label={project.name}
                data-color={project.color}
              >
                <ProjectName project={project} />
                {milestones.length === 0 && <p className="muted">No milestones</p>}
                {PARTS.map((horizon) => {
                  const own = milestones.filter((milestone) => milestone.horizon === horizon);
                  const labels = own.map(({ target }) =>
                    target === null ? '' : nameOfTick(target, scale),
                  );
                  return own.length === 0 ? null : (
                    <ul
                      key={horizon}
                      aria-label={horizon === null ? 'Time line' : HORIZON_NAMES[horizon]}
                    >
                      {own.map((milestone, index) => {
                        const label = horizon === null ? labels[index] : HORIZON_NAMES[horizon];
                        const before = horizon === null ? labels[index - 1] : label;
                        const isFirst = index === 0 || label !== before;
                        return card(project.key, milestone, isFirst ? { label } : {});
                      })}
                    </ul>
                  );
                })}
              </section>
            ))
          ) : (
            <div className="roadmap-canvas" style={{ width: NAMES + width + GROUPS }}>
              <div className="axis muted">
                <div className="axis-start" />
                <div className="axis-line">
                  {ticks.map(([date, label]) => (
                    <span key={date} data-tick={date} style={{ left: xOf(line, date) }}>
                      {label}
                    </span>
                  ))}
                  <span className="today" data-today={today} style={{ left: todayAt }}>
                    Today
                  </span>
                </div>
                <div className="groups" aria-hidden="true">
                  {HORIZONS.map((horizon) => (
                    <span key={horizon}>{HORIZON_NAMES[horizon]}</span>
                  ))}
                </div>
              </div>
              <div className="roads">
                <div className="tick-lines" aria-hidden="true">
                  {ticks.map(([date]) => (
                    <span key={date} style={{ left: xOf(line, date) }} />
                  ))}
                  <span className="today" style={{ left: todayAt }} />
                </div>
                {rows.map(({ project, milestones }) => {
                  const { key, name } = project;
                  const dated = milestones.filter(({ target }) => target !== null);
                  const starts = dated.map(({ target }) => xOf(line, target ?? today));
                  const lanes = lanesOf(starts);
                  return (
                    <section
                      key={key}
                      className="road"
                      aria-label={name}
                      data-color={project.color}
                    >
                      <ProjectName project={project} />
                      <div className="road-line">
                        {milestones.length === 0 && <p className="muted">No milestones</p>}
                        <Target project={key} className="dated" label="Time line">
                          {dated.map((milestone, index) =>
                            card(key, milestone, {
                              style: {
                                gridRow: (lanes[index] ?? 0) + 1,
                                marginLeft: starts[index] ?? 0,
                              },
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
                      <div className="groups">
                        {HORIZONS.map((horizon) => (
                          <Target
                            key={horizon}
                            project={key}
                            horizon={horizon}
                            className="horizon"
                            label={HORIZON_NAMES[horizon]}
                          >
                            {milestones
                              .filter((milestone) => milestone.horizon === horizon)
                              .map((milestone) => card(key, milestone))}
                          </Target>
                        ))}
                      </div>
                    </section>
                  );
                })}
              </div>
            </div>
          )}
        </section>
      )}
      {asked !== undefined && (
        <WhenDialog
          milestone={asked.milestone}
          onMove={async (when) => {
            focusRef.current = String(asked.milestone.milestone);
            return move(asked.project, asked.milestone, when);
          }}
          onClose={() => {
            focusRef.current = String(asked.milestone.milestone);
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
      <PlanHead layout="roadmap">
        <ScaleLinks />
        <NewMilestone />
      </PlanHead>
      {data === undefined ? (
        <Pending error={error} />
      ) : (
        <RoadmapView roadmap={data} updatedAt={dataUpdatedAt} />
      )}
    </>
  );
}
