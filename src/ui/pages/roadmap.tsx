// The open milestones of all projects (SPEC.md, R-039). Those with a date are on a line, and the
// others are in the columns Now, Next and Later, where the owner drags them or uses a menu.
import {
  draggable,
  dropTargetForElements,
  monitorForElements,
} from '@atlaskit/pragmatic-drag-and-drop/element/adapter';
import { useMutation, useMutationState, useQuery } from '@tanstack/react-query';
import {
  useEffect,
  useEffectEvent,
  useRef,
  useState,
  type JSX,
  type MouseEvent,
  type ReactNode,
  type RefObject,
} from 'react';
import { Link, useLocation } from 'wouter';
import type { Horizon, Roadmap, RoadmapMilestone } from '../../shared/schemas.ts';
import { queries, send } from '../api.ts';
import { formatDay, HORIZON_NAMES } from '../format.ts';
import { useIsPhone } from '../media.ts';
import { NewMilestone } from '../milestones.tsx';
import { MoreActions, type MenuItem } from '../more-actions.tsx';
import { Field, LaterError, Pending, SendForm, showProblem } from '../parts.tsx';
import '../head.css';
import '../roadmap.css';

const HORIZONS = Object.keys(HORIZON_NAMES) as Horizon[];

/** A milestone that goes to a column. */
interface Move {
  project: string;
  milestone: number;
  name: string;
  horizon: Horizon;
}
type OnMove = (move: Move) => void;

const MOVING = ['milestone'];

const pathOf = (project: string, milestone: number): string =>
  `/api/projects/${project}/milestones/${milestone}`;

/** The milestones with a move that the server did not answer yet. */
const withMove = (milestones: RoadmapMilestone[], move: Move): RoadmapMilestone[] =>
  milestones.map((milestone) =>
    milestone.milestone === move.milestone
      ? { ...milestone, target: null, horizon: move.horizon }
      : milestone,
  );

function Milestone({
  milestone: { milestone, project, name, target, horizon, progress },
  onMove,
}: {
  milestone: RoadmapMilestone;
  onMove: OnMove;
}): JSX.Element {
  const [, navigate] = useLocation();
  const ref = useRef<HTMLLIElement>(null);
  const [isDragged, setIsDragged] = useState(false);
  /** There, the columns are below each other, and a finger scrolls. */
  const isPhone = useIsPhone();
  const { key } = project;
  useEffect(() => {
    const element = ref.current;
    return element === null || isPhone
      ? undefined
      : draggable({
          element,
          getInitialData: () => ({ project: key, milestone, name, horizon }),
          onDragStart: () => {
            setIsDragged(true);
          },
          onDrop: () => {
            setIsDragged(false);
          },
        });
  }, [key, milestone, name, horizon, isPhone]);
  const href = `/projects/${key}?milestone=${milestone}`;
  const dateLabel = target === null ? 'Set a date' : 'Change the date';
  const items: MenuItem[] = [
    ...HORIZONS.filter((other) => other !== horizon).map((other) => ({
      label: `Move to ${HORIZON_NAMES[other]}`,
      onSelect: () => {
        onMove({ project: key, milestone, name, horizon: other });
      },
    })),
    {
      label: dateLabel,
      title: `Date of ${name}`,
      dialog: (close) => (
        <SendForm
          method="PATCH"
          path={pathOf(key, milestone)}
          label="Save"
          onDone={close}
          onCancel={close}
        >
          <Field label="Target date" name="target" type="date" defaultValue={target ?? ''} />
        </SendForm>
      ),
    },
  ];
  const facts = [
    ...(target === null ? [] : [formatDay(target)]),
    project.name,
    progress.total === 0 ? 'No tasks' : `${progress.completed} of ${progress.total}`,
  ];
  return (
    <li
      ref={ref}
      className={`goal-card${isDragged ? ' dragged' : ''}`}
      data-milestone={milestone}
      onClick={({ target: clicked }: MouseEvent) => {
        // The whole card opens the milestone. Its link, its menu and a dialog do their own.
        if (clicked instanceof Element && clicked.closest('a, button, .popup, dialog') === null) {
          navigate(href);
        }
      }}
    >
      {/* The card is what the owner drags, not the link. */}
      <Link href={href} className="goal-name" draggable={false}>
        {name}
      </Link>
      <span className="goal-facts muted">{facts.join(' · ')}</span>
      <MoreActions label="Move" name={`Move ${name}`} items={items} />
    </li>
  );
}

/** One of Now, Next and Later. It takes the milestones of the others, and those with a date. */
function Column({
  horizon,
  onMove,
  children,
}: {
  horizon: Horizon;
  onMove: OnMove;
  children: ReactNode;
}): JSX.Element {
  const ref = useRef<HTMLElement>(null);
  const [isOver, setIsOver] = useState(false);
  const move = useEffectEvent(onMove);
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
      canDrop: ({ source }) => source.data['horizon'] !== horizon,
      onDragEnter: () => {
        setIsOver(true);
      },
      onDragLeave: leave,
      onDrop: ({ source }) => {
        leave();
        const { project, milestone, name } = source.data as unknown as Move;
        move({ project, milestone, name, horizon });
      },
    });
  }, [horizon]);
  return (
    <section ref={ref} className={isOver ? 'over' : undefined} aria-labelledby={`lane-${horizon}`}>
      <h2 id={`lane-${horizon}`}>{HORIZON_NAMES[horizon]}</h2>
      <ul>{children}</ul>
    </section>
  );
}

/** The card that had the focus gets it again when it went to another list. */
function useKeptFocus(): RefObject<HTMLDivElement | null> {
  const areaRef = useRef<HTMLDivElement>(null);
  const lastRef = useRef<string>(undefined);
  useEffect(() => {
    const follow = ({ target }: Event): void => {
      lastRef.current =
        target instanceof Element
          ? target.closest<HTMLElement>('[data-milestone]')?.dataset['milestone']
          : undefined;
    };
    const forget = (): void => {
      lastRef.current = undefined;
    };
    document.addEventListener('focusin', follow);
    document.addEventListener('pointerdown', forget);
    return () => {
      document.removeEventListener('focusin', follow);
      document.removeEventListener('pointerdown', forget);
    };
  }, []);
  useEffect(() => {
    if (lastRef.current === undefined || document.activeElement !== document.body) {
      return;
    }
    const button = areaRef.current?.querySelector<HTMLElement>(
      `[data-milestone="${lastRef.current}"] .more-actions > button`,
    );
    button?.focus({ preventScroll: true });
    // With the keyboard, the page follows the focus. With a pointer, it stays.
    if (button?.matches(':focus-visible') === true) {
      button.scrollIntoView({ block: 'nearest' });
    }
  });
  return areaRef;
}

function RoadmapView({ milestones: saved }: { milestones: RoadmapMilestone[] }): JSX.Element {
  const areaRef = useKeptFocus();
  const [announced, setAnnounced] = useState('');
  const [problem, setProblem] = useState<Error>();
  /** The milestones when a drag began. A card that leaves the page would end the drag. */
  const [held, setHeld] = useState<RoadmapMilestone[]>();
  const waiting = useMutationState({
    filters: { mutationKey: MOVING, status: 'pending' },
    select: ({ state }) => state.variables as Move,
  });
  const shown = waiting.reduce(withMove, held ?? saved);
  const { mutate } = useMutation({
    mutationKey: MOVING,
    // One after the other, in the order of the owner.
    scope: { id: 'milestone' },
    mutationFn: async ({ project, milestone, horizon }: Move) =>
      send('PATCH', pathOf(project, milestone), { horizon }),
    onError: (error) => {
      setProblem(error);
      setAnnounced('');
    },
  });
  const onMove: OnMove = (move) => {
    setProblem(undefined);
    setAnnounced(`${move.name} is in ${HORIZON_NAMES[move.horizon]}`);
    mutate(move);
  };
  const hold = useEffectEvent(() => {
    setHeld(shown);
  });
  useEffect(
    () =>
      monitorForElements({
        onDragStart: () => {
          hold();
        },
        onDrop: () => {
          setHeld(undefined);
        },
      }),
    [],
  );
  const cards = (horizon: Horizon | null): JSX.Element[] =>
    shown
      .filter((milestone) => milestone.horizon === horizon)
      // A date has its order from the server. In a column, the oldest is first.
      .toSorted((one, other) => (horizon === null ? 0 : one.milestone - other.milestone))
      .map((milestone) => (
        <Milestone key={milestone.milestone} milestone={milestone} onMove={onMove} />
      ));
  const dated = cards(null);
  return (
    <div ref={areaRef} className="roadmap">
      <p role="status" className="hidden-text">
        {announced}
      </p>
      {problem !== undefined && (
        <p ref={showProblem} className="danger" role="alert">
          {problem.message}
        </p>
      )}
      {dated.length > 0 && (
        <ol className="dates" aria-label="With a date">
          {dated}
        </ol>
      )}
      <div className="lanes">
        {HORIZONS.map((horizon) => (
          <Column key={horizon} horizon={horizon} onMove={onMove}>
            {cards(horizon)}
          </Column>
        ))}
      </div>
    </div>
  );
}

/** How many milestones are now (SPEC.md, R-084). */
function toHeadline({ milestones }: Roadmap): string {
  if (milestones.length === 0) {
    return 'No milestones yet';
  }
  const now = milestones.filter(({ horizon }) => horizon === 'now').length;
  return `${now === 0 ? 'No' : now} ${now === 1 ? 'milestone' : 'milestones'} now`;
}

export function RoadmapPage(): JSX.Element {
  const { data, error } = useQuery(queries.roadmap);
  return (
    <>
      <title>Roadmap · Docket</title>
      <div className="way">
        <span className="here">Roadmap</span>
        <span className="space" />
        <NewMilestone />
      </div>
      <header className="top">
        <h1 tabIndex={-1}>{data === undefined ? 'Roadmap' : toHeadline(data)}</h1>
      </header>
      {data === undefined ? (
        <Pending error={error} />
      ) : (
        <>
          <LaterError error={error} />
          {data.milestones.length > 0 && <RoadmapView milestones={data.milestones} />}
        </>
      )}
    </>
  );
}
