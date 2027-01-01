// What the UI shows about a task. The UI calculates nothing, so everything is decided here.
import type {
  Activity,
  Actor,
  Category,
  Comment,
  FieldChange,
  Handover,
  Image,
  Note,
  Notification,
  OwnerAction,
  OwnerForm,
  PullRequest,
  PullWarning,
  Review,
  Step,
  Submission,
  Suggestion,
} from '../shared/schemas.ts';

const FLOW: Category[] = ['backlog', 'ready', 'active', 'review', 'done', 'completed'];

/** One entry of the stored history. */
export interface Move {
  /** Its place in the history of all tasks. */
  row: number;
  to: Category;
  by: Actor;
  at: string;
  /** The comment of a send-back or the reason of a cancellation. */
  note: string;
  /** For a move to Review, the submission itself. Otherwise the one whose review caused the move. */
  submission: number | null;
  /** 1 when the owner took it back, 2 when it is the Undo itself (SPEC.md, R-078). */
  undone: 0 | 1 | 2;
}

/** A question with its end. Without an answer, a move by the owner closed it. */
export interface StoredQuestion {
  number: number;
  by: Actor;
  at: string;
  text: string;
  options: Suggestion[];
  ended_at: string | null;
  answer: string | null;
  /** What the owner added to the answer. */
  note: string | null;
  /** The last move of the task before the end. */
  last_move: number | null;
  notification: Notification;
}

export interface StoredChange extends FieldChange {
  by: Actor;
  at: string;
}

export interface StoredNote extends Note {
  kind: 'progress' | 'release';
}

export interface History {
  /** A takeover is a move to the same category. The ones that the owner took back are not here. */
  moves: Move[];
  notes: StoredNote[];
  submissions: Submission[];
  reviews: Review[];
  handovers: Pick<Handover, 'by' | 'at'>[];
  questions: StoredQuestion[];
  changes: StoredChange[];
  comments: Pick<Comment, 'number' | 'by' | 'at'>[];
  images: Pick<Image, 'by' | 'at'>[];
  deletions: { kind: 'comment' | 'image'; by: Actor; at: string }[];
}

/** An agent may change these, but it needs a reason to open them again (SPEC.md, R-064). */
export function isFinished(category: Category): boolean {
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
      return [];
    case 'cancelled':
      return ['reopen'];
  }
}

/** The categories of the work that is not finished. Only a hand-over leads to Done. */
export function ownerMoves(category: Category): Category[] {
  const open: Category[] = ['backlog', 'ready', 'active', 'review'];
  return open.includes(category) ? open.filter((other) => other !== category) : [];
}

/** Such as owner/repository#12. */
export function pullName(url: string): string {
  return new URL(url).pathname.slice(1).replace('/pull/', '#');
}

/** What the owner must know before they accept a Done task (SPEC.md, R-029). */
export function pullWarnings({
  state,
  checks,
  head,
  submitted,
}: Pick<PullRequest, 'state' | 'checks' | 'head' | 'submitted'>): PullWarning[] {
  if (submitted === null) {
    return [];
  }
  return [
    ...(head === submitted ? [] : (['new_commit'] as const)),
    ...(checks === 'failing' ? (['failing_check'] as const) : []),
    ...(state === 'closed' ? (['closed'] as const) : []),
  ];
}

export function ownerForms(category: Category): OwnerForm[] {
  switch (category) {
    case 'backlog':
    case 'ready':
    case 'active':
    case 'review':
      return ['cancel'];
    case 'done':
      return ['send_back', 'cancel'];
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
  const minutes = (step: Category): number => minutesIn(step, history.moves, now);
  if (category === 'cancelled') {
    return [...FLOW.filter((step) => visited.has(step)), category].map((step) => ({
      category: step,
      state: step === category ? 'current' : 'passed',
      by: stepActor(step, history),
      minutes: minutes(step),
    }));
  }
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
      minutes: step === 'completed' ? null : minutes(step),
    };
  });
}

function moveText(move: Move, previous: Move | undefined): string {
  if (previous === undefined) {
    return `Created in ${categoryName(move.to)}`;
  }
  if (move.undone === 2) {
    return 'Took the change back';
  }
  if (previous.to === move.to) {
    return 'Took the task over';
  }
  if (move.to === 'completed') {
    return 'Completed the task';
  }
  if (move.to === 'cancelled') {
    return 'Cancelled the task';
  }
  if (previous.to === 'done' && move.by.kind === 'owner') {
    return 'Sent the task back';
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

function reviewEntries(review: Review, moves: Move[]): Entry[] {
  const { by, at, reviewer, findings } = review;
  const verdict = review.outcome === 'approve' ? 'Approved' : 'Requested changes';
  const result = moves.find(
    (move) => move.to !== 'review' && move.submission === review.submission,
  );
  return [
    { by, at, text: `${verdict} as ${reviewer}`, details: findings },
    ...(result === undefined
      ? []
      : [
          {
            by: result.by,
            at,
            text: `Moved to ${categoryName(result.to)}`,
            details: [],
            change: { field: 'category' as const, old: 'review', new: result.to },
          },
        ]),
  ];
}

/** Another entry stands for this move: a submission, a review, a release, a question or a hand-over. */
function hasOwnEntry({ to, by, undone }: Move): boolean {
  return (
    undone === 0 &&
    ((by.kind === 'system' && to !== 'completed') ||
      (to === 'review' && by.kind === 'agent') ||
      to === 'done' ||
      (to === 'ready' && by.claim !== undefined))
  );
}

/** The change of the category that came with the end of a claim. */
function changeWith(
  entry: { by: Actor; at: string },
  to: Category,
  moves: Move[],
): FieldChange | undefined {
  const index = moves.findIndex(
    (move) =>
      move.to === to &&
      move.at === entry.at &&
      move.by.claim === entry.by.claim &&
      move.submission === null &&
      hasOwnEntry(move),
  );
  return moveAt(index, moves);
}

/** Only the first of several submissions in Review moved the task. */
function submissionChange(number: number, moves: Move[]): FieldChange | undefined {
  return moveAt(
    moves.findIndex((move) => move.to === 'review' && move.submission === number),
    moves,
  );
}

function moveAt(index: number, moves: Move[]): FieldChange | undefined {
  const move = moves[index];
  return move === undefined ? undefined : moveChange(move, moves[index - 1]);
}

function questionEntries(question: StoredQuestion, moves: Move[]): Entry[] {
  const { by, at, text, options, ended_at, answer, note, notification } = question;
  // The question itself is gone from the page when it has an end.
  const result = notification === 'failed' ? '. The notification failed' : '';
  const asked = {
    by,
    at,
    text: `Asked you${result}`,
    details: [
      text,
      ...options.map(({ answer: words, result: then }) =>
        then === null ? words : `${words}: ${then}`,
      ),
    ],
    change: changeWith(question, 'ready', moves),
  };
  return ended_at === null
    ? [asked]
    : [
        asked,
        {
          by: { kind: 'owner' },
          at: ended_at,
          text: answer === null ? 'Closed the question without an answer' : 'Answered',
          details: [answer, note].filter((part) => part !== null),
        },
      ];
}

/** The newest entry first. `moves` has all of them, also what the owner took back. */
export function toActivity(history: History, moves: Move[]): Activity[] {
  const { notes, submissions, reviews, handovers, questions, changes } = history;
  const plain = (text: string, entries: { by: Actor; at: string }[]): Entry[] =>
    entries.map(({ by, at }) => ({ by, at, text, details: [] }));
  const own = moves
    .map((move, index) => ({ move, previous: moves[index - 1] }))
    .filter(({ move, previous }) => previous?.to === move.to || !hasOwnEntry(move))
    .map(({ move, previous }) => ({
      by: move.by,
      at: move.at,
      text: moveText(move, previous),
      details: move.note === '' ? [] : [move.note],
      change: moveChange(move, previous),
      last: move.to === 'completed' || move.to === 'cancelled' || move.undone !== 0,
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
  // A submission can link the pull requests. This comes first, also in the same millisecond.
  const linking = (submission: Submission): StoredChange[] =>
    changes.filter(
      ({ field, by, at }) =>
        field === 'pull_requests' &&
        at === submission.at &&
        by.claim === submission.by.claim &&
        submissions.find((other) => other.at === at) === submission,
    );
  const linked = new Set(submissions.flatMap(linking));
  const changeEntry = ({ by, at, ...change }: StoredChange): Entry => ({
    by,
    at,
    text: CHANGED[change.field],
    details: [],
    change,
  });
  const work = submissions.flatMap((submission): Entry[] => {
    const { number, revision, pull_requests, note, by, at } = submission;
    return [
      ...linking(submission).map(changeEntry),

      {
        by,
        at,
        text: `Submission ${number}`,
        details: [
          ...(revision === null ? [] : [revision]),
          ...pull_requests.map(({ name, commit }) => `${name} ${commit}`),
          ...(note === '' ? [] : [note]),
        ],
        change: submissionChange(number, moves),
      },
      ...reviews
        .filter((review) => review.submission === number)
        .flatMap((review) => reviewEntries(review, moves)),
    ];
  });
  work.push(
    ...notes.map(({ by, at, text, kind }) => ({
      by,
      at,
      text: kind === 'release' ? 'Gave the task back' : 'Progress',
      details: [text],
      change: kind === 'release' ? changeWith({ by, at }, 'ready', moves) : undefined,
    })),
  );
  work.push(
    ...handovers.map(({ by, at }) => ({
      by,
      at,
      text: 'Handed the task over',
      details: [],
      change: changeWith({ by, at }, 'done', moves),
    })),
    ...questions.flatMap((question) => questionEntries(question, moves)),
    ...changes.filter((change) => !linked.has(change)).map(changeEntry),
    ...history.deletions.flatMap((deletion) =>
      plain(`Deleted ${deletion.kind === 'comment' ? 'a comment' : 'an image'}`, [deletion]),
    ),
  );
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
