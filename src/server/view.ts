// What the UI shows about a task. The UI calculates nothing, so everything is decided here.
import type {
  Activity,
  Actor,
  Category,
  Handover,
  Note,
  OwnerAction,
  Review,
  Step,
  Submission,
} from '../shared/schemas.ts';

const FLOW: Category[] = ['backlog', 'ready', 'active', 'review', 'done', 'completed'];

/** One entry of the stored history. */
export interface Move {
  to: Category;
  by: Actor;
  at: string;
}

export interface StoredNote extends Note {
  kind: 'progress' | 'release';
}

export interface History {
  /** A takeover is a move to the same category. */
  moves: Move[];
  notes: StoredNote[];
  submissions: Submission[];
  reviews: Review[];
  handover: Handover | null;
}

export function categoryName(category: Category): string {
  return category.charAt(0).toUpperCase() + category.slice(1);
}

export function minutesBetween(from: string, to: string): number {
  return Math.max(0, Math.floor((Date.parse(to) - Date.parse(from)) / 60_000));
}

/** The rules use this list too, so the UI never offers an action that Docket refuses. */
export function ownerActions(category: Category): OwnerAction[] {
  switch (category) {
    case 'backlog':
      return ['release', 'complete'];
    case 'ready':
    case 'active':
    case 'review':
    case 'done':
      return ['complete'];
    case 'completed':
    case 'cancelled':
      return [];
  }
}

/** Who did the work of a step: the worker, the reviewer, or who moved the task there. */
function stepActor(category: Category, { moves, reviews }: History): Actor | null {
  const arrivals = moves.filter((move) => move.to === category);
  if (category === 'review') {
    return reviews.at(-1)?.by ?? null;
  }
  if (category === 'active') {
    return arrivals.findLast((move) => move.by.kind === 'agent')?.by ?? null;
  }
  return arrivals.at(-1)?.by ?? null;
}

/** The time in a category, over all visits. */
function minutesIn(category: Category, moves: Move[], now: string): number {
  const time = moves.reduce(
    (sum, move, index) =>
      move.to === category
        ? sum + Math.max(0, Date.parse(moves[index + 1]?.at ?? now) - Date.parse(move.at))
        : sum,
    0,
  );
  return Math.floor(time / 60_000);
}

export function toSteps(history: History, category: Category, now: string): Step[] {
  const visited = new Set(history.moves.map((move) => move.to));
  const current = FLOW.indexOf(category);
  return FLOW.filter((step) => step !== 'backlog' || visited.has(step)).map((step): Step => {
    const position = FLOW.indexOf(step);
    if (position > current || !visited.has(step)) {
      return { category: step, state: 'open', by: null, minutes: null };
    }
    return {
      category: step,
      state: position === current ? 'current' : 'passed',
      by: stepActor(step, history),
      minutes: step === 'completed' ? null : minutesIn(step, history.moves, now),
    };
  });
}

function moveText(move: Move, previous: Move | undefined): string {
  if (previous === undefined) {
    return `Created in ${categoryName(move.to)}`;
  }
  if (previous.to === move.to) {
    return 'Took the task over';
  }
  if (move.to === 'completed') {
    return 'Completed the task';
  }
  return move.to === 'active' && move.by.kind === 'agent'
    ? 'Started the work'
    : `Moved to ${categoryName(move.to)}`;
}

type Entry = Omit<Activity, 'number'>;

function reviewEntries(review: Review, moves: Move[]): Entry[] {
  const { by, at, reviewer, findings } = review;
  const verdict = review.outcome === 'approve' ? 'Approved' : 'Requested changes';
  // Docket moves the task in the same transaction, so the time is the same.
  const result = moves.find((move) => move.by.kind === 'system' && move.at === at);
  return [
    { by, at, text: `${verdict} as ${reviewer}`, details: findings },
    ...(result === undefined
      ? []
      : [{ by: result.by, at, text: `Moved to ${categoryName(result.to)}`, details: [] }]),
  ];
}

/** Another entry stands for this move: a submission, a review, a release or a hand-over. */
function hasOwnEntry({ to, by }: Move): boolean {
  return (
    by.kind === 'system' ||
    to === 'review' ||
    to === 'done' ||
    (to === 'ready' && by.claim !== undefined)
  );
}

/** The newest entry first. */
export function toActivity({ moves, notes, submissions, reviews, handover }: History): Activity[] {
  const own = moves
    .map((move, index) => ({ move, previous: moves[index - 1] }))
    .filter(({ move, previous }) => previous?.to === move.to || !hasOwnEntry(move))
    .map(({ move, previous }) => ({
      by: move.by,
      at: move.at,
      text: moveText(move, previous),
      details: [],
      last: move.to === 'completed',
    }));
  const work = submissions.flatMap(({ number, revision, note, by, at }): Entry[] => [
    { by, at, text: `Submission ${number}`, details: note === '' ? [revision] : [revision, note] },
    ...reviews
      .filter((review) => review.submission === number)
      .flatMap((review) => reviewEntries(review, moves)),
  ]);
  work.push(
    ...notes.map(({ by, at, text, kind }) => ({
      by,
      at,
      text: kind === 'release' ? 'Gave the task back' : 'Progress',
      details: [text],
    })),
  );
  if (handover !== null) {
    work.push({ by: handover.by, at: handover.at, text: 'Handed the task over', details: [] });
  }
  // The sort is stable. This order decides between entries of the same millisecond.
  const entries: Entry[] = [
    ...own.filter((entry) => !entry.last),
    ...work,
    ...own.filter((entry) => entry.last),
  ].map(({ by, at, text, details }) => ({ by, at, text, details }));
  return entries
    .sort((a, b) => Date.parse(a.at) - Date.parse(b.at))
    .map((entry, index) => ({ number: index + 1, ...entry }))
    .reverse();
}
