// What the UI shows about a task. The UI calculates nothing, so everything is decided here.
import type {
  Activity,
  Actor,
  Comment,
  FieldChange,
  Image,
  Note,
  PullChecks,
  PullState,
  PullWarning,
  TaskState,
} from '../shared/schemas.ts';

/** The categories of 0.3. */
export type PastCategory =
  'backlog' | 'ready' | 'active' | 'review' | 'done' | 'completed' | 'cancelled';

/** One entry of the stored history. */
export interface Move {
  /** Its place in the history of all tasks. */
  row: number;
  to: TaskState;
  cancelled: boolean;
  /** What 0.3 called it. Its history keeps these names (SPEC.md, R-090). */
  category: PastCategory | null;
  by: Actor;
  at: string;
  /** The reason of a cancellation or of a reopening. */
  note: string;
  /** The task was finished with this move, and waited for its merge. */
  waits: boolean;
  /** 1 when the owner took it back, 2 when it is the Undo itself (SPEC.md, R-078). */
  undone: 0 | 1 | 2;
}

export interface StoredChange extends FieldChange {
  by: Actor;
  at: string;
}

/** `submission` and the kinds after it come from the flow of 0.3 (SPEC.md, R-090). */
export interface StoredNote extends Note {
  kind:
    | 'progress'
    | 'release'
    | 'finish'
    | 'submission'
    | 'review'
    | 'handover'
    | 'question'
    | 'answer'
    | 'send_back';
}

interface History {
  notes: StoredNote[];
  changes: StoredChange[];
  comments: Pick<Comment, 'number' | 'by' | 'at'>[];
  images: Pick<Image, 'by' | 'at'>[];
  deletions: { kind: 'comment' | 'image'; by: Actor; at: string }[];
}

/** Also Done of 0.3, from which an agent needed a reason to open a task again. */
export function isFinished({ to, category }: Pick<Move, 'to' | 'category'>): boolean {
  return to === 'done' || category === 'done';
}

export function toActor({
  actor,
  key_name,
  claim = null,
}: {
  actor: Actor['kind'];
  key_name: string | null;
  claim?: number | null;
}): Actor {
  if (actor !== 'agent') {
    return { kind: actor };
  }
  return { kind: 'agent', name: key_name ?? '', ...(claim === null ? {} : { claim }) };
}

const capital = (name: string): string => name.charAt(0).toUpperCase() + name.slice(1);

export const stateName = (state: TaskState): string => capital(state);

/** Where a task is, as the end of a sentence. */
export const whereIs = ({ state, cancelled }: { state: TaskState; cancelled: boolean }): string =>
  cancelled ? 'is cancelled' : `is in ${stateName(state)}`;

/** The name that the history has for the target of a move. */
const nameOf = ({ to, cancelled, category }: Move): string =>
  category ?? (cancelled ? 'cancelled' : to);

export function minutesBetween(from: string, to: string): number {
  return Math.max(0, Math.floor((Date.parse(to) - Date.parse(from)) / 60_000));
}

/** Such as owner/repository#12. */
export function pullName(url: string): string {
  return new URL(url).pathname.slice(1).replace('/pull/', '#');
}

/** What can stop the merge that a task waits for (SPEC.md, R-029). */
export function pullWarnings({
  state,
  checks,
}: {
  state: PullState;
  checks: PullChecks;
}): PullWarning[] {
  return [
    ...(checks === 'failing' ? (['failing_check'] as const) : []),
    ...(state === 'closed' ? (['closed'] as const) : []),
  ];
}

/** Whether only who works changed. The names of 0.3 and of now can be two for one state. */
const isTakeover = (move: Move, previous: Move): boolean =>
  nameOf(previous) === nameOf(move) ||
  (previous.to === move.to && move.category === null && move.by.kind === 'agent');

function moveText(move: Move, previous: Move | undefined): string {
  if (previous === undefined) {
    return `Created in ${capital(nameOf(move))}`;
  }
  if (move.undone === 2) {
    return 'Took the change back';
  }
  if (move.waits) {
    return 'Finished the work, which waits for its merge';
  }
  if (isTakeover(move, previous)) {
    return 'Took the task over';
  }
  if (move.cancelled) {
    return 'Cancelled the task';
  }
  if (move.to === 'done') {
    return move.by.kind === 'agent' ? 'Finished the work' : 'Completed the task';
  }
  // Docket opens no task again. It moved some of 0.3 that nobody had accepted (SPEC.md, R-090).
  if (isFinished(previous) && move.by.kind !== 'system') {
    return 'Reopened the task';
  }
  const isStart = move.to === 'doing' && (move.category ?? 'active') === 'active';
  return isStart && move.by.kind === 'agent'
    ? 'Started the work'
    : `Moved to ${capital(nameOf(move))}`;
}

/** Only a change has both values. */
type Entry = Omit<Activity, 'number' | 'change' | 'comment'> & {
  change?: FieldChange | undefined;
  comment?: number;
  /** The move that the entry shows, by its place among all moves. */
  move?: number | undefined;
};

/** The oldest entry first. Moves of the same millisecond keep the order in which they happened. */
function inOrder(entries: Entry[]): Entry[] {
  const sorted = entries.toSorted((a, b) => Date.parse(a.at) - Date.parse(b.at));
  const places = [...sorted.keys()].filter((place) => sorted[place]?.move !== undefined);
  const moves = places
    .flatMap((place) => sorted[place] ?? [])
    .sort((a, b) => {
      const time = Date.parse(a.at) - Date.parse(b.at);
      return time === 0 ? (a.move ?? 0) - (b.move ?? 0) : time;
    });
  for (const [index, place] of places.entries()) {
    const move = moves[index];
    if (move !== undefined) {
      sorted[place] = move;
    }
  }
  return sorted;
}

const CHANGED: Record<FieldChange['field'], string> = {
  state: 'Moved the task',
  title: 'Changed the title',
  description: 'Changed the description',
  checklist: 'Changed the checklist',
  priority: 'Changed the priority',
  for_owner: 'Changed who can do it',
  labels: 'Changed the labels',
  due: 'Changed the due date',
  milestone: 'Changed the milestone',
  blocked_by: 'Changed the blockers',
  position: 'Changed the place',
  links: 'Changed the links',
  ideas: 'Changed the ideas',
  pull_requests: 'Changed the pull requests',
};

function moveChange(move: Move, previous: Move | undefined): FieldChange | undefined {
  return previous === undefined || isTakeover(move, previous)
    ? undefined
    : { field: 'state', old: nameOf(previous), new: nameOf(move) };
}

/** What the activity calls a note, and the moves that the same call made with it. */
const NOTES: Record<StoredNote['kind'], { text: string; moves: string[] }> = {
  progress: { text: 'Progress', moves: [] },
  release: { text: 'Gave the task back', moves: ['later', 'next', 'backlog', 'ready'] },
  finish: { text: 'Finished the work', moves: ['doing', 'done', 'active', 'completed'] },
  submission: { text: 'Submitted the work', moves: ['review'] },
  review: { text: 'Reviewed the work', moves: [] },
  handover: { text: 'Handed the task over', moves: ['done'] },
  question: { text: 'Asked you', moves: ['ready'] },
  answer: { text: 'Answered', moves: [] },
  send_back: { text: 'Sent the task back', moves: ['ready'] },
};

/** The move of the same moment that a note stands for. Each move has one note at most. */
function moveOf(
  { kind, text, by, at }: StoredNote,
  moves: Move[],
  taken: Set<Move>,
): Move | undefined {
  const found = moves.find(
    (move) =>
      move.at === at &&
      move.by.kind === by.kind &&
      move.by.claim === by.claim &&
      move.undone === 0 &&
      NOTES[kind].moves.includes(nameOf(move)) &&
      !taken.has(move) &&
      // The first one created the task or started the work.
      move !== moves[0] &&
      (kind !== 'send_back' || text === `Sent back: ${move.note}`) &&
      (kind !== 'finish' || move.to === 'done' || move.waits),
  );
  if (found !== undefined) {
    taken.add(found);
  }
  return found;
}

/** The newest entry first. `moves` has all of them, also what the owner took back. */
export function toActivity(history: History, moves: Move[]): Activity[] {
  const { notes, changes } = history;
  const before = new Map(moves.map((move, index) => [move, moves[index - 1]]));
  const placeOf = new Map(moves.map((move, index) => [move, index]));
  const taken = new Set<Move>();
  const plain = (text: string, entries: { by: Actor; at: string }[]): Entry[] =>
    entries.map(({ by, at }) => ({ by, at, text, details: [] }));
  const work = [
    // The new links come before the end of the work that they came with.
    ...changes.map(({ by, at, ...change }): Entry => ({
      by,
      at,
      text: CHANGED[change.field],
      details: [],
      change,
    })),
    ...notes.map((note): Entry => {
      const { by, at, kind, text } = note;
      const move = moveOf(note, moves, taken);
      return {
        by,
        at,
        text: move?.waits === true ? moveText(move, before.get(move)) : NOTES[kind].text,
        details: [text],
        change: move === undefined ? undefined : moveChange(move, before.get(move)),
        move: move === undefined ? undefined : placeOf.get(move),
      };
    }),
    ...history.deletions.flatMap((deletion) =>
      plain(`Deleted ${deletion.kind === 'comment' ? 'a comment' : 'an image'}`, [deletion]),
    ),
  ];
  const own = moves
    .filter((move) => !taken.has(move))
    .map((move) => ({
      by: move.by,
      at: move.at,
      text: moveText(move, before.get(move)),
      details: move.note === '' ? [] : [move.note],
      change: moveChange(move, before.get(move)),
      move: placeOf.get(move),
      last:
        move.to === 'done' ||
        move.waits ||
        move.undone !== 0 ||
        // Docket moves a task because of something, such as a review in 0.3.
        move.by.kind === 'system',
    }));
  const added = [
    ...plain('Added an image', history.images),
    ...history.comments.map(({ number, by, at }): Entry => ({
      by,
      at,
      text: 'Commented',
      details: [],
      comment: number,
    })),
  ];
  // The sort is stable. This order decides between entries of the same millisecond.
  const entries: Entry[] = [
    ...own.filter((entry) => !entry.last),
    ...added,
    ...work,
    ...own.filter((entry) => entry.last),
  ];
  return inOrder(entries)
    .map(({ by, at, text, details, change, comment = null }, index) => ({
      number: index + 1,
      by,
      at,
      text,
      details,
      change: change ?? null,
      comment,
    }))
    .reverse();
}
