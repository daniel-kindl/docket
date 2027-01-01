// What the UI shows about a task. The UI calculates nothing, so everything is decided here.
import type {
  Activity,
  Actor,
  Comment,
  FieldChange,
  Image,
  Note,
  PastCategory,
  PullChecks,
  PullState,
  PullWarning,
} from '../shared/schemas.ts';

/** One entry of the stored history. */
export interface Move {
  /** Its place in the history of all tasks. */
  row: number;
  to: PastCategory;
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

/** Also Done of 0.3. An agent needs a reason to open such a task again (SPEC.md, R-064). */
export function isFinished(category: PastCategory): boolean {
  return category === 'done' || category === 'completed' || category === 'cancelled';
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

export function categoryName(category: PastCategory): string {
  return category.charAt(0).toUpperCase() + category.slice(1);
}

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

function moveText(move: Move, previous: Move | undefined): string {
  if (previous === undefined) {
    return `Created in ${categoryName(move.to)}`;
  }
  if (move.undone === 2) {
    return 'Took the change back';
  }
  if (move.waits) {
    return 'Finished the work, which waits for its merge';
  }
  if (previous.to === move.to) {
    return 'Took the task over';
  }
  if (move.to === 'completed') {
    return move.by.kind === 'agent' ? 'Finished the work' : 'Completed the task';
  }
  if (move.to === 'cancelled') {
    return 'Cancelled the task';
  }
  if (isFinished(previous.to)) {
    return 'Reopened the task';
  }
  return move.to === 'active' && move.by.kind === 'agent'
    ? 'Started the work'
    : `Moved to ${categoryName(move.to)}`;
}

/** Only a change has both values. */
type Entry = Omit<Activity, 'number' | 'change' | 'comment'> & {
  change?: FieldChange | undefined;
  comment?: number;
};

const CHANGED: Record<FieldChange['field'], string> = {
  category: 'Moved the task',
  status: 'Changed the status',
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
  return previous === undefined || previous.to === move.to
    ? undefined
    : { field: 'category', old: previous.to, new: move.to };
}

/** What the activity calls a note, and the moves that the same call made with it. */
const NOTES: Record<StoredNote['kind'], { text: string; moves: PastCategory[] }> = {
  progress: { text: 'Progress', moves: [] },
  release: { text: 'Gave the task back', moves: ['backlog', 'ready'] },
  finish: { text: 'Finished the work', moves: ['active', 'completed'] },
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
      NOTES[kind].moves.includes(move.to) &&
      !taken.has(move) &&
      // The first one created the task or started the work.
      move !== moves[0] &&
      (kind !== 'send_back' || text === `Sent back: ${move.note}`) &&
      (kind !== 'finish' || move.to === 'completed' || move.waits),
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
      last:
        move.to === 'completed' ||
        move.to === 'cancelled' ||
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
  return entries
    .sort((a, b) => Date.parse(a.at) - Date.parse(b.at))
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
