import type {
  Actor,
  Category,
  BackupProblem,
  GitHubProblem,
  Horizon,
  IdeaState,
  TaskMilestone,
  Notification,
  Priority,
  PullChecks,
  PullState,
  PullWarning,
  TimeKind,
} from '../shared/schemas.ts';
import type { Failure } from '../shared/update.ts';

const TIME = new Intl.DateTimeFormat('en-GB', {
  dateStyle: 'medium',
  timeStyle: 'short',
  // The server writes it into the page.
  timeZone: document.documentElement.dataset['timeZone'],
});

export function formatTime(at: string): string {
  return TIME.format(new Date(at));
}

const DATE = new Intl.DateTimeFormat('en-GB', {
  dateStyle: 'medium',
  timeZone: document.documentElement.dataset['timeZone'],
});

/** The day of a moment. */
export function formatDate(at: string): string {
  return DATE.format(new Date(at));
}

const CLOCK = new Intl.DateTimeFormat('en-GB', {
  timeStyle: 'short',
  timeZone: document.documentElement.dataset['timeZone'],
});

/** The time of a moment whose day is already there. */
export function formatHour(at: string): string {
  return CLOCK.format(new Date(at));
}

const HALF_DAY = 12 * 60 * 60 * 1000;

/** The time of a moment that is mostly today. */
export function formatClock(at: number): string {
  return (Date.now() - at < HALF_DAY ? CLOCK : TIME).format(at);
}

/** A format for calendar days, which have no time zone. The year 0000 is the year 1 BC. */
export function dayFormat(
  options: Intl.DateTimeFormatOptions,
): (from: string, to?: string) => string {
  const inYears = new Intl.DateTimeFormat('en-GB', { ...options, timeZone: 'UTC' });
  const before = new Intl.DateTimeFormat('en-GB', { ...options, era: 'short', timeZone: 'UTC' });
  return (from, to = from) =>
    (from.startsWith('0000') ? before : inYears).formatRange(new Date(from), new Date(to));
}

export const formatDay = dayFormat({ day: 'numeric', month: 'short', year: 'numeric' });

/** Tracked time: all of it, in hours and minutes. */
export function formatWork(minutes: number): string {
  const hours = Math.floor(minutes / 60);
  const rest = `${minutes % 60}\u00a0min`;
  return hours === 0 ? rest : `${hours}\u00a0h ${rest}`;
}

/** Tracked time where there is little room, such as 3 h, 1 h 35 or 40 min. */
export function formatHours(minutes: number): string {
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return hours === 0
    ? `${rest}\u00a0min`
    : `${hours}\u00a0h${rest === 0 ? '' : `\u00a0${String(rest).padStart(2, '0')}`}`;
}

export function formatMinutes(minutes: number): string {
  const units: [number, string][] = [
    [Math.floor(minutes / 1440), 'd'],
    [Math.floor(minutes / 60) % 24, 'h'],
    [minutes % 60, 'min'],
  ];
  const first = units.findIndex(([count]) => count > 0);
  return first === -1
    ? '0 min'
    : units
        .slice(first, first + 2)
        .filter(([count]) => count > 0)
        .map(([count, unit]) => `${count} ${unit}`)
        .join(' ');
}

export const CATEGORY_NAMES: Record<Category, string> = {
  backlog: 'Backlog',
  ready: 'Ready',
  active: 'Active',
  review: 'Review',
  done: 'Done',
  completed: 'Completed',
  cancelled: 'Cancelled',
};

/** What the filter "Status" has: the categories and what waits for the owner. */
export const STATUS_NAMES = { waiting: 'Needs you', ...CATEGORY_NAMES };

export const HORIZON_NAMES: Record<Horizon, string> = {
  now: 'Now',
  next: 'Next',
  later: 'Later',
};

/** The target date of a milestone, or else its horizon. */
export function milestoneWhen({
  target,
  horizon,
}: Pick<TaskMilestone, 'target' | 'horizon'>): string {
  if (target !== null) {
    return formatDay(target);
  }
  return horizon === null ? '' : HORIZON_NAMES[horizon];
}

export const IDEA_STATE_NAMES: Record<IdeaState, string> = {
  new: 'New',
  used: 'Used',
  archived: 'Archived',
};

export const PRIORITY_NAMES: Record<Priority, string> = {
  urgent: 'Urgent',
  high: 'High',
  normal: 'Normal',
  low: 'Low',
};

export const PULL_STATES: Record<PullState, string> = {
  open: 'Open',
  draft: 'Draft',
  merged: 'Merged',
  closed: 'Closed',
  unreadable: 'Docket cannot read it',
};

export const PULL_CHECKS: Record<PullChecks, string> = {
  none: 'No checks',
  running: 'Checks run',
  passing: 'Checks passed',
  failing: 'Checks failed',
};

export const PULL_WARNINGS: Record<PullWarning, string> = {
  new_commit: 'New commit after the hand-over',
  failing_check: 'A check failed',
  closed: 'Closed without a merge',
};

export const GITHUB_PROBLEMS: Record<GitHubProblem, string> = {
  missing: 'No GitHub token',
  invalid: 'The GitHub token is not valid',
  quota: 'The GitHub quota is used up',
  unreachable: 'GitHub does not answer',
};

export const BACKUP_PROBLEMS: Record<BackupProblem, string> = {
  no_folder: 'The folder is not there',
  not_allowed: 'Docket cannot write to the folder',
  no_space: 'No space left on the disk',
  damaged: 'The copy is damaged',
  unknown: 'The copy did not work',
};

/** SPEC.md, Table 5. */
export const UPDATE_FAILURES: Record<Failure, string> = {
  no_helper: 'The helper did not answer',
  no_github: 'GitHub did not answer',
  refused: 'This version cannot be installed',
  download: 'The download failed',
  disk_full: 'The disk is full',
  copy: 'The data could not be copied',
  not_started: 'The new version did not start',
  interrupted: 'The update was interrupted',
};

export const TIME_KINDS: Record<TimeKind, string> = {
  working: 'Working',
  review: 'Review',
  timer: 'Your timer',
  waiting: 'Waiting',
};

/** A message that arrived needs no words. */
export const NOTIFICATION_NAMES: Record<Notification, string> = {
  waiting: '',
  sent: '',
  failed: 'The notification failed',
  off: 'Notifications are off',
};

export function actorName(actor: Actor): string {
  switch (actor.kind) {
    case 'owner':
      return 'You';
    case 'system':
      return 'Docket';
    case 'agent':
      return actor.name ?? '';
  }
}

/** A size in bytes, with the units of the limits: 1 kB is 1,000 bytes. */
export function formatSize(bytes: number): string {
  if (bytes < 1_000) {
    return `${bytes}\u00a0B`;
  }
  const [size, unit] = bytes < 999_950 ? [bytes / 1_000, 'kB'] : [bytes / 1_000_000, 'MB'];
  return `${Math.round(size * 10) / 10}\u00a0${unit}`;
}

/** What the columns of a board can be. Empty is by status or category. */
export const GROUP_NAMES = {
  '': 'Status',
  priority: 'Priority',
  label: 'Label',
  milestone: 'Milestone',
  project: 'Project',
};

export const CLAIM_NAMES = { none: 'No claim', held: 'Held', stale: 'Stale' };

export const SORT_NAMES = {
  priority: 'Priority',
  due: 'Due date',
  created: 'Created',
  since: 'Time in step',
  title: 'Title',
  status: 'Status',
  project: 'Project',
  milestone: 'Milestone',
};

/** The words for a day, as a filter takes them. */
export const DAYS = {
  yesterday: 'Yesterday',
  today: 'Today',
  tomorrow: 'Tomorrow',
  last_week: 'Last week',
  this_week: 'This week',
  next_week: 'Next week',
  last_month: 'Last month',
  this_month: 'This month',
  next_month: 'Next month',
};
export const DUE_WORDS = { overdue: 'Overdue', ...DAYS, none: 'No date' };
