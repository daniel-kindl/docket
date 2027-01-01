// The one set of schemas for MCP, the web API and the UI (SPEC.md, C-004).
import { z } from 'zod';
import type { Failure } from './update.ts';

/** In the order of the flow. */
/** The name of a column in the web API. No category has it. */
export const WAITING = 'waiting';

/** The states of SPEC.md, Table 1, in the order of a page. */
const TASK_STATES = ['doing', 'next', 'later', 'done'] as const;
export type TaskState = (typeof TASK_STATES)[number];

export const CATEGORIES = [
  'backlog',
  'ready',
  'active',
  'review',
  'done',
  'completed',
  'cancelled',
] as const;
export type Category = (typeof CATEGORIES)[number];

/** The most urgent first. */
export const PRIORITIES = ['urgent', 'high', 'normal', 'low'] as const;
export type Priority = (typeof PRIORITIES)[number];

const line = (max: number): z.ZodString => z.string().trim().min(1).max(max);
const text = (max: number): z.ZodString => z.string().max(max);
/** The space of a value in a JSON answer. A quote or a line break needs two characters. */
const space = (value: unknown): number => JSON.stringify(value).length - 2;
// An answer to an agent has at most 20,000 characters (SPEC.md, R-015). These limits make the
// longest task, submission, review and note fit into one.
const name = (max: number): z.ZodString =>
  line(max).refine((value) => !/[\p{Cc}\p{Cs}]/u.test(value), 'must be one line of plain text');
const limited = (schema: z.ZodString, max: number): z.ZodString =>
  schema.refine((value) => space(value) <= max, {
    error: `must have at most ${max} characters. A quote, a backslash or a line break counts as two`,
  });

const taskId = z
  .string()
  .regex(/^[A-Z][A-Z0-9]{1,9}-[1-9][0-9]{0,8}$/, 'must be a task ID such as PLEAT-42')
  .describe('Task ID, such as PLEAT-42');
const projectKey = z
  .string()
  .regex(/^[A-Z][A-Z0-9]{1,9}$/, 'must be 2 to 10 capital letters and digits, letter first')
  .describe('Project key, such as PLEAT');
const claimId = z
  .string()
  .min(1)
  .max(100)
  .describe('The secret claim_id that next_task or start_task gave you');
const dueDate = z.iso.date().describe('Calendar day, such as 2027-01-31');
const note = limited(line(1_000), 2_000);
const reason = limited(line(1_000), 1_000);
// The reply of the owner and its question always fit into an answer, before any note.
const REPLY_SPACE = 1_200;
const reply = limited(line(REPLY_SPACE), REPLY_SPACE);

// Ten findings of 400 characters, with the quotes and commas around them.
const FINDINGS_SPACE = 4_100;

// The form of the owner and the history separate labels with a comma.
const label = z
  .string()
  .trim()
  // One stored form for each letter, before its length counts.
  .normalize('NFC')
  .min(1)
  .max(40)
  .refine((value) => !/[\p{Cc}\p{Cs}]/u.test(value), 'must be one line of plain text')
  .refine((value) => !value.includes(','), 'must not contain a comma');
const webAddress = z
  .url({ protocol: /^https?$/, error: 'must be an address that begins with http:// or https://' })
  .max(2_000)
  // The history separates the name and the address with a space.
  .refine((value) => !/\s/u.test(value), 'must not contain a space');
const link = z.strictObject({
  url: webAddress,
  label: z
    .string()
    .trim()
    .max(100)
    .refine((value) => !/[\p{Cc}\p{Cs}]/u.test(value), 'must be one line of plain text')
    .default(''),
});
const newItem = z.strictObject({ text: name(300), done: z.boolean().optional() });
const editedItem = newItem.extend({
  id: z.int().positive().optional().describe('Of an item that the task has. Without it, a new one'),
});
// A refused edit returns the title, the description and the checklist in one answer.
const CHECKLIST_SPACE = 5_000;
const fitting = <Item extends typeof newItem>(item: Item): z.ZodArray<Item> =>
  z
    .array(item)
    .max(50)
    .refine(
      (items) => items.reduce((sum, { text }) => sum + space(text), 0) <= CHECKLIST_SPACE,
      `must have at most ${CHECKLIST_SPACE} characters together`,
    );
const PULL_ADDRESS = 'must be an address such as https://github.com/owner/repository/pull/12';
// A pull request has one address, so another host, a user name or a longer path is refused before
// any connection (SPEC.md, R-030).
const pullAddress = z
  .string()
  .regex(
    /^https:\/\/github\.com\/[A-Za-z0-9][A-Za-z0-9_-]{0,99}\/[A-Za-z0-9._-]{1,100}\/pull\/[1-9][0-9]{0,8}$/,
    PULL_ADDRESS,
  )
  .refine((address) => !/\/\.{1,2}\//.test(address), PULL_ADDRESS);
const pullRequests = z
  .array(pullAddress)
  .max(10)
  // GitHub does not tell small and capital letters apart.
  .transform((list) => {
    const lower = list.map((address) => address.toLowerCase());
    return list.filter((_, index) => lower.indexOf(lower[index] ?? '') === index);
  });
const labels = z.array(label).max(20);
const links = z.array(link).max(20);
const BLOCKERS = 50;
/** The most entries of each list of one call about the Dump. */
const MOST_RELATED = 50;
const ideaNumber = z.int().positive().describe('Number of the item of the Dump');

/** When a milestone without a target date is meant to be reached. */
const HORIZONS = ['now', 'next', 'later'] as const;
export type Horizon = (typeof HORIZONS)[number];
const MILESTONE_STATES = ['open', 'reached'] as const;
export type MilestoneState = (typeof MILESTONE_STATES)[number];
const milestoneNumber = z.int().positive().describe('Number of a milestone, from list_projects');
const horizon = z.enum(HORIZONS);
const workspaceNumber = z.int().positive().describe('Number of the workspace');
const projectName = name(100);
const position = z
  .int()
  .positive()
  .describe('The place in the list, from 1. A larger number means the end');
const repository = z
  .url({ protocol: /^https$/, error: 'must be an address that begins with https://' })
  .max(2_000)
  .refine((value) => !/\s/u.test(value), 'must not contain a space');
/** A description that does not fit into one answer comes in parts. */
const projectDescription = text(30_000);
const listCursor = z.string().min(1).max(100).optional().describe('To read the rest of an answer');

/** A project has a key and a workspace when it is made. An edit cannot change them. */
function checkProject(
  input: {
    project?: unknown;
    workspace?: unknown;
    name?: unknown;
    key?: unknown;
    repository?: unknown;
    description?: unknown;
    position?: unknown;
    archived?: unknown;
  },
  context: z.RefinementCtx,
): void {
  const add = (field: string, message: string): void => {
    context.addIssue({ code: 'custom', path: [field], message });
  };
  if (input.project === undefined) {
    for (const field of ['workspace', 'name', 'key'] as const) {
      if (input[field] === undefined) {
        add(field, 'is required for a new project');
      }
    }
    return;
  }
  for (const field of ['workspace', 'key'] as const) {
    if (input[field] !== undefined) {
      add(field, 'never changes, so leave it out of an edit');
    }
  }
  const { name, repository: address, description, position: place, archived } = input;
  if ([name, address, description, place, archived].every((value) => value === undefined)) {
    add('project', 'must come with at least one field to change');
  }
}

function checkWorkspace(
  input: { workspace?: unknown; name?: unknown; position?: unknown; archived?: unknown },
  context: z.RefinementCtx,
): void {
  const { workspace, name, position: place, archived } = input;
  if (workspace === undefined && name === undefined) {
    context.addIssue({
      code: 'custom',
      path: ['name'],
      message: 'is required for a new workspace',
    });
  }
  if (workspace !== undefined && [name, place, archived].every((value) => value === undefined)) {
    context.addIssue({
      code: 'custom',
      path: ['workspace'],
      message: 'must come with at least one field to change',
    });
  }
}

/** A milestone has one of a target date and a horizon, and the one that is given wins. */
function checkWhen(
  { target, horizon: group }: { target?: unknown; horizon?: unknown },
  context: z.RefinementCtx,
): void {
  const add = (path: string, message: string): void => {
    context.addIssue({ code: 'custom', path: [path], message });
  };
  if (typeof target === 'string' && typeof group === 'string') {
    add('horizon', 'cannot come with a target date. A milestone has one of them');
  } else if (target === null && typeof group !== 'string') {
    add('target', 'can only be null with a horizon, which replaces it');
  } else if (group === null && typeof target !== 'string') {
    add('horizon', 'can only be null with a target date, which replaces it');
  }
}

interface MilestoneInput {
  milestone?: unknown;
  project?: unknown;
  name?: unknown;
  description?: unknown;
  state?: unknown;
  target?: unknown;
  horizon?: unknown;
}

/** A new milestone needs a project, a name and a time. Its project never changes. */
function checkMilestone(input: MilestoneInput, context: z.RefinementCtx): void {
  const add = (field: string, message: string): void => {
    context.addIssue({ code: 'custom', path: [field], message });
  };
  checkWhen(input, context);
  const { milestone, project, name, description, state, target, horizon: group } = input;
  if (milestone === undefined) {
    for (const [field, value] of Object.entries({ project, name })) {
      if (value === undefined) {
        add(field, 'is required for a new milestone');
      }
    }
    if ((target ?? group) === undefined) {
      add('target', 'a target or a horizon is required for a new milestone');
    }
    return;
  }
  if (project !== undefined) {
    add('project', 'never changes, so leave it out of an edit');
  }
  if ([name, description, state, target, group].every((value) => value === undefined)) {
    add('milestone', 'must come with at least one field to change');
  }
}

const statusNumber = z.int().positive().describe('Number of the status');
const statusName = name(50);
const category = z.enum(CATEGORIES);

/** A status has a category when it is made. An edit cannot change it. */
function checkStatus(
  input: { status?: unknown; category?: unknown; name?: unknown; position?: unknown },
  context: z.RefinementCtx,
): void {
  const add = (field: string, message: string): void => {
    context.addIssue({ code: 'custom', path: [field], message });
  };
  if (input.status === undefined) {
    for (const field of ['category', 'name'] as const) {
      if (input[field] === undefined) {
        add(field, 'is required for a new status');
      }
    }
    return;
  }
  if (input.category !== undefined) {
    add('category', 'never changes, so leave it out of an edit');
  }
  if (input.name === undefined && input.position === undefined) {
    add('status', 'must come with a name or a position');
  }
}

const FOR_OWNER = 'True for work that only the owner can do. Nobody can start such a task';

const newTask = z.strictObject({
  project: projectKey,
  title: name(200),
  description: limited(text(10_000), 10_000).optional().describe('Markdown'),
  checklist: fitting(newItem).optional().describe('What must be true before the task is done'),
  priority: z.enum(PRIORITIES).optional().describe('Default: normal'),
  for_owner: z.boolean().optional().describe(FOR_OWNER),
  labels: labels.optional(),
  due: dueDate.optional(),
  milestone: milestoneNumber.optional().describe('A milestone of the same project'),
  blocked_by: z.array(taskId).max(BLOCKERS).optional(),
  links: links.optional(),
});

const REF = /^[a-z0-9-]{1,40}$/;
const linkedTask = newTask.extend({
  ref: z
    .string()
    .regex(REF, 'ref must have 1 to 40 lower-case letters, digits and hyphens')
    .optional()
    .describe('A name for this call only, so that other tasks can name this one'),
  blocked_by: z
    .array(
      z.union([taskId, z.templateLiteral(['ref:', z.string().regex(REF)])], {
        error: 'must be a task ID or ref:<name>',
      }),
    )
    .max(BLOCKERS)
    .optional()
    .describe('Tasks that must be finished first: IDs, or ref:<name> for a task of this call'),
  idea: ideaNumber.optional().describe('An item of the Dump from which the task is made'),
});

const newTasks = z
  .array(linkedTask)
  .min(1)
  .max(50)
  .superRefine((tasks, context) => {
    const refs = tasks.flatMap(({ ref }) => (ref === undefined ? [] : [ref]));
    tasks.forEach(({ ref, blocked_by }, index) => {
      if (ref !== undefined && refs.indexOf(ref) !== refs.lastIndexOf(ref)) {
        const message = `"${ref}" is used twice`;
        context.addIssue({ code: 'custom', path: [index, 'ref'], message });
      }
      for (const blocker of blocked_by ?? []) {
        if (blocker.startsWith('ref:') && !refs.includes(blocker.slice(4))) {
          const message = `no task of this call has the ref "${blocker.slice(4)}"`;
          context.addIssue({ code: 'custom', path: [index, 'blocked_by'], message });
        }
      }
    });
  });

// A field that is absent stays as it is, and null clears it.
const changes = z.strictObject({
  title: name(200).optional(),
  description: limited(text(10_000), 10_000).nullable().optional().describe('Markdown'),
  checklist: fitting(editedItem)
    .nullable()
    .optional()
    .describe('The whole list. An item keeps its tick with its id and the same text'),
  priority: z.enum(PRIORITIES).nullable().optional(),
  for_owner: z.boolean().nullable().optional().describe(FOR_OWNER),
  labels: labels.nullable().optional().describe('The whole list'),
  due: dueDate.nullable().optional(),
  milestone: milestoneNumber.nullable().optional().describe('A milestone of the same project'),
  blocked_by: z.array(taskId).max(BLOCKERS).nullable().optional().describe('The whole list of IDs'),
  links: links.nullable().optional().describe('The whole list'),
  ideas: z
    .array(ideaNumber)
    .max(MOST_RELATED)
    .nullable()
    .optional()
    .describe('The whole list of numbers of the items of the Dump'),
  pull_requests: pullRequests
    .nullable()
    .optional()
    .describe('The whole list of GitHub addresses. A change ends the last submission'),
  status: statusNumber
    .optional()
    .describe('Another status of the same category, by its number from list_projects'),
  position: position
    .optional()
    .describe('The place in its state in its project, from 1. A larger number means the end'),
});
export type TaskChanges = z.output<typeof changes>;

const version = z.int().positive();

/** One stored form of a text of the Dump: its line breaks, and no empty line around it. */
const tidy = (value: string): string =>
  value
    .replace(/\r\n?/g, '\n')
    .replace(/^(?:[ \t]*\n)+/, '')
    .trimEnd();
const ideaText = z
  .string()
  .transform(tidy)
  .pipe(z.string().max(30_000, 'must have at most 30,000 characters'));

/** In the one field of a new item, a line that is only a web address is a link. */
function splitContent(content: string): { text: string; links: { url: string }[] } {
  const isAddress = (line: string): boolean => /^https?:\/\/\S+$/i.test(line) && URL.canParse(line);
  const lines = content.split(/\r\n?|\n/);
  const addresses = lines.map((line) => line.trim()).filter(isAddress);
  return {
    text: lines.filter((line) => !isAddress(line.trim())).join('\n'),
    links: [...new Set(addresses)].map((url) => ({ url })),
  };
}
const hasChange = (edit: { changes: object }): boolean =>
  Object.values(edit.changes).some((value) => value !== undefined);
const NO_CHANGE = { path: ['changes'], error: 'must name at least one field' };
/** The text that two people can edit at the same time (SPEC.md, R-017). */
export function changesText({ title, description, checklist }: TaskChanges): boolean {
  return title !== undefined || description !== undefined || checklist !== undefined;
}
const hasVersion = (edit: { changes: TaskChanges; version?: number | undefined }): boolean =>
  edit.version !== undefined || !changesText(edit.changes);
const NO_VERSION = {
  path: ['version'],
  error: 'is required for a new title, description or checklist',
};

/** The largest file, in bytes. */
export const FILE_LIMIT = 25_000_000;
const comment = line(30_000);
const fileName = name(255);

/** One list of what a call adds to an item. */
const related = <Entry extends z.ZodType>(entry: Entry): z.ZodOptional<z.ZodArray<Entry>> =>
  z.array(entry).min(1).max(MOST_RELATED).optional();

function checkAnnotation(
  input: {
    idea: number;
    tags?: unknown;
    note?: unknown;
    tasks?: unknown;
    projects?: unknown;
    ideas?: number[] | undefined;
  },
  context: z.RefinementCtx,
): void {
  const { idea, tags, note, tasks, projects, ideas } = input;
  if ([tags, note, tasks, projects, ideas].every((value) => value === undefined)) {
    const message = 'or note, tasks, projects or ideas is required';
    context.addIssue({ code: 'custom', path: ['tags'], message });
  }
  if (ideas?.includes(idea) === true) {
    const message = 'an item has no relation to itself';
    context.addIssue({ code: 'custom', path: ['ideas'], message });
  }
}

const requestId = z
  .string()
  .min(1)
  .max(100)
  .optional()
  .describe('Any text. A repeated call with the same one within 24 hours changes nothing');

/** How an agent names a file of an item. Images of tasks have numbers of their own. */
const IDEA_FILE = 'idea-file-';
export const ideaFileId = (number: number): string => `${IDEA_FILE}${number}`;
export const ideaFileNumber = (id: string): number => Number(id.slice(IDEA_FILE.length));

const FILE_HINT = 'must be the number of an image of a task, or a text such as idea-file-7';
const fileId = z.union(
  [
    z.int(FILE_HINT).positive(FILE_HINT),
    z.string().regex(/^idea-file-[1-9][0-9]{0,14}$/, FILE_HINT),
  ],
  { error: FILE_HINT },
);

/** An upload is for one thing, and only a task has claims. */
function checkUpload(
  input: { task?: unknown; idea?: unknown; claim_id?: unknown },
  context: z.RefinementCtx,
): void {
  const add = (field: string, message: string): void => {
    context.addIssue({ code: 'custom', path: [field], message });
  };
  if (input.task !== undefined && input.idea !== undefined) {
    add('idea', 'cannot come with task, so name one of the two');
  }
  if (input.task === undefined && input.claim_id !== undefined) {
    add('claim_id', 'is only for an upload to a task');
  }
}

/** A new item has no version and no state to change. An edit of the content names the version. */
function checkIdea(
  input: {
    idea?: unknown;
    version?: unknown;
    text?: unknown;
    links?: unknown;
    archived?: unknown;
  },
  context: z.RefinementCtx,
): void {
  const add = (field: string, message: string): void => {
    context.addIssue({ code: 'custom', path: [field], message });
  };
  const { idea, version: read, text: written, links: listed, archived } = input;
  if (idea === undefined) {
    if (read !== undefined) {
      add('version', 'is only for an edit, so leave it out for a new item');
    }
    if (archived !== undefined) {
      add('archived', 'is only for an item that is there, so leave it out for a new one');
    }
    return;
  }
  if (written === undefined && listed === undefined) {
    if (archived === undefined) {
      add('text', 'or links or archived is required with idea');
    }
  } else if (read === undefined) {
    add('version', 'is required for a new text or new links');
  }
}

/** A day of a report. Other centuries are mistakes. */
const periodDay = z.iso.date().regex(/^2/, 'must be a day from the year 2000 on');
const isPeriod = ({ from, to }: { from: string; to: string }): boolean => from <= to;
const NO_PERIOD = { path: ['to'], error: 'must not be before from' };
const localTime = z.iso
  .datetime({ local: true, precision: -1, error: 'must be a time such as 2027-01-04T10:00' })
  .regex(/^2.{15}$/, 'must be a time such as 2027-01-04T10:00');

const CLAIM_STATES = ['none', 'held', 'stale'] as const;
/** Days, weeks and months that are over or go on, as words relative to today. */
const PAST_WORDS = [
  'yesterday',
  'today',
  'last_week',
  'this_week',
  'last_month',
  'this_month',
] as const;
const DAY_WORDS = [...PAST_WORDS, 'tomorrow', 'next_week', 'next_month'] as const;
export type DayWord = (typeof DAY_WORDS)[number];

const query = line(200);
const period = z
  .strictObject({ from: dueDate.optional(), to: dueDate.optional() })
  .refine(({ from, to }) => from !== undefined || to !== undefined, 'must have from, to or both')
  .refine(
    ({ from, to }) => from === undefined || to === undefined || from <= to,
    'must not have from after to',
  );
const anyOf = <Item extends z.ZodType>(item: Item): z.ZodOptional<z.ZodArray<Item>> =>
  z.array(item).min(1).max(50).optional();
const creator = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('owner') }),
  z.strictObject({
    kind: z.literal('agent'),
    name: name(40).optional(),
    key: z
      .int()
      .positive()
      .optional()
      .describe('Number of the key, as a view answers it. With a name too, this counts'),
  }),
  z.strictObject({ kind: z.literal('system') }),
]);

const milestoneChoice = z.union([
  // Without `abort`, the error for a wrong number does not name the other form.
  z
    .int({ abort: true })
    .positive({ abort: true })
    .describe('Number of a milestone, from list_projects'),
  z.literal('none'),
]);

/** Which tasks a list has. All given fields hold, and the values of a list are alternatives. */
const filter = z.strictObject({
  workspaces: anyOf(workspaceNumber),
  projects: anyOf(projectKey),
  text: query.optional().describe('Words, as in query'),
  categories: anyOf(z.enum([...CATEGORIES, WAITING])).describe(
    'waiting: Needs you, so each task in Done and each one with an open question to the owner',
  ),
  statuses: anyOf(statusNumber),
  priorities: anyOf(z.enum(PRIORITIES)),
  labels: anyOf(label),
  milestones: anyOf(milestoneChoice).describe(
    'Numbers of milestones, from list_projects. none: tasks without one',
  ),
  due: z.union([z.enum([...DAY_WORDS, 'overdue', 'none']), period]).optional(),
  completed: z
    .union([z.enum(PAST_WORDS), period])
    .optional()
    .describe('Tasks that are Completed now, by the day when they became Completed'),
  created_by: anyOf(creator),
  claim: z
    .enum(CLAIM_STATES)
    .optional()
    .describe('none: nobody holds it. stale: no activity for two hours. held: else'),
  for_owner: z.boolean().optional().describe('Whether only the owner can do it'),
});
export type Filter = z.output<typeof filter>;

/** The filter of a view. Its scope has the workspaces and the projects. */
const viewFilter = filter.omit({ workspaces: true, projects: true }).extend({
  // A view keeps a filter whose statuses were all removed, so it must be able to send it back.
  statuses: z
    .array(z.int().positive())
    .max(50)
    .optional()
    .describe('An empty list selects nothing'),
  milestones: z
    .array(milestoneChoice)
    .max(50)
    .optional()
    .describe(
      'Numbers of milestones, and none for tasks without one. An empty list selects nothing',
    ),
});
export type ViewFilter = z.output<typeof viewFilter>;

const VIEW_LAYOUTS = ['board', 'list', 'calendar', 'roadmap'] as const;
type ViewLayout = (typeof VIEW_LAYOUTS)[number];

const SORT_KEYS = [
  'priority',
  'due',
  'created',
  'since',
  'title',
  'status',
  'project',
  'milestone',
] as const;
const viewSort = z.strictObject({
  by: z
    .enum(SORT_KEYS)
    .describe(
      'priority: the most urgent first. due: tasks without a date are last. status: by category, then place. project and milestone: the order of the lists, tasks without a milestone last',
    ),
  descending: z.boolean().default(false),
});
export type ViewSort = z.output<typeof viewSort>;

/** What the board of a view can have as columns in place of the statuses or categories. */
const GROUPS = ['priority', 'label', 'milestone', 'project'] as const;
export type ViewGroup = (typeof GROUPS)[number];

const viewNumber = z.int().positive().describe('Number of a saved view, from list_projects');

const viewScope = z.union(
  [
    z.literal('all'),
    z.strictObject({ workspaces: z.array(workspaceNumber).min(1).max(50) }),
    z.strictObject({ projects: z.array(projectKey).min(1).max(50) }),
  ],
  { error: 'must be "all", {workspaces} or {projects}, with 1 to 50 of them' },
);
export type ViewScope = z.output<typeof viewScope>;

const viewFields = {
  name: name(100).optional(),
  scope: viewScope.optional().describe('Which projects. Required for a new view'),
  filter: viewFilter.nullable().optional().describe('The whole filter. null clears it'),
  sort: viewSort.nullable().optional().describe('null clears it'),
  group: z
    .enum(GROUPS)
    .nullable()
    .optional()
    .describe(
      'The columns of a board in place of statuses or categories, or the groups of a list. null clears it',
    ),
  layout: z.enum(VIEW_LAYOUTS).optional().describe('Required for a new view'),
};

interface ViewInput {
  view?: unknown;
  name?: unknown;
  scope?: unknown;
  filter?: unknown;
  sort?: unknown;
  group?: unknown;
  layout?: unknown;
}

/** A new view needs a name, a scope and a layout, and an edit at least one field. */
function checkView(input: ViewInput, context: z.RefinementCtx): void {
  const add = (field: string, message: string): void => {
    context.addIssue({ code: 'custom', path: [field], message });
  };
  if (input.view === undefined) {
    for (const field of ['name', 'scope', 'layout'] as const) {
      if (input[field] === undefined) {
        add(field, 'is required for a new view');
      }
    }
    return;
  }
  const { view: _, ...fields } = input;
  if (Object.values(fields).every((value) => value === undefined)) {
    add('view', 'must come with at least one field to change');
  }
}

/** What `find` can look for. An archived item is found only on request (SPEC.md, R-048). */
const FIND_KINDS = ['task', 'milestone', 'idea', 'archived_idea'] as const;
export type FindKind = (typeof FIND_KINDS)[number];
const kinds = z.array(z.enum(FIND_KINDS)).min(1).max(10);

/** A filter and a view select tasks only. */
function checkKinds(
  input: { kinds?: FindKind[] | undefined; filter?: unknown; view?: unknown },
  context: z.RefinementCtx,
): void {
  const isLimited = input.filter !== undefined || input.view !== undefined;
  if (isLimited && input.kinds?.some((kind) => kind !== 'task') === true) {
    context.addIssue({
      code: 'custom',
      path: ['kinds'],
      message:
        'can only be task with filter or view. Leave out milestone, idea and archived_idea, or leave out filter and view',
    });
  }
}

export const toolInputs = {
  next_task: z.strictObject({
    project: projectKey.optional().describe('Only tasks of this project'),
    label: label.optional().describe('Only tasks with this label'),
    view: viewNumber.optional().describe('Only tasks of this saved view'),
  }),
  find: z
    .strictObject({
      query: query
        .optional()
        .describe('Words of tasks, milestones or items of the Dump, or a task ID'),
      kinds: kinds
        .optional()
        .describe(
          'What to find. Default: task, milestone and idea, with filter or view task. archived_idea finds archived items',
        ),
      filter: filter.optional(),
      view: viewNumber
        .optional()
        .describe('The tasks of this saved view in its order. query and filter narrow them'),
      limit: z
        .int()
        .positive()
        .max(200)
        .optional()
        .describe('The most tasks and items of one answer. Default: 50'),
      cursor: listCursor,
    })
    .superRefine(checkKinds),
  get_task: z.strictObject({
    task: taskId,
    cursor: z.string().min(1).max(100).optional().describe('From a long answer, to read the rest'),
  }),
  create_tasks: z.strictObject({ tasks: newTasks, request_id: requestId }),
  update_task: z
    .strictObject({
      task: taskId,
      changes,
      version: version
        .optional()
        .describe('The version that you read. Required for title, description and checklist'),
      claim_id: claimId.optional().describe('When you hold the claim of this task'),
      request_id: requestId,
    })
    .refine(hasChange, NO_CHANGE)
    .refine(hasVersion, NO_VERSION),
  start_task: z.strictObject({
    task: taskId,
    take_over: z.boolean().optional().describe('True to take a task from a stale claim'),
  }),
  move_task: z.strictObject({
    task: taskId,
    to: z.enum(['backlog', 'ready', 'completed']),
    position: position
      .optional()
      .describe('The place there, from 1. Without it, the end. Not with completed'),
    reason: reason.optional().describe('Required to reopen a finished task'),
    request_id: requestId,
  }),
  log_progress: z.strictObject({
    claim_id: claimId,
    note: note
      .optional()
      .describe('What the next agent must know. Without it, the claim stays yours'),
    tick: z.array(z.int().positive()).max(50).optional().describe('IDs of done checklist items'),
    request_id: requestId,
  }),
  release_task: z.strictObject({
    claim_id: claimId,
    note: note.describe('Why you stop, and what the next agent must know'),
    request_id: requestId,
  }),
  submit_for_review: z.strictObject({
    claim_id: claimId,
    pull_requests: pullRequests
      .optional()
      .describe('The GitHub addresses of all pull requests of the task. Without it, they stay'),
    revision: name(200)
      .optional()
      .describe(
        'Exactly what to review, such as a full commit hash. Required without a pull request',
      ),
    note: limited(text(1_000), 1_000).optional().describe('What the reviewer must know'),
    request_id: requestId,
  }),
  record_review: z
    .strictObject({
      task: taskId,
      submission: z.int().positive().describe('Number of the submission that was reviewed'),
      reviewer: name(100).describe('Who did the review'),
      outcome: z.enum(['approve', 'request_changes']),
      findings: z
        .array(line(400))
        .max(20)
        .refine((findings) => space(findings) <= FINDINGS_SPACE, {
          error: 'must have at most 4000 characters together',
        })
        .optional()
        .describe(
          'Required with request_changes. One problem in each entry, 4000 characters together',
        ),
      request_id: requestId,
    })
    .refine((review) => review.outcome === 'approve' || (review.findings ?? []).length > 0, {
      path: ['findings'],
      error: 'is required with request_changes',
    }),
  finish_task: z.strictObject({
    claim_id: claimId,
    summary: line(4_000).describe('Markdown. What changed, for the owner'),
    how_to_check: line(4_000).describe('Markdown. The steps with which the owner can check it'),
    not_tested: line(4_000).optional().describe('Markdown. What you did not test, for the owner'),
    ui_change: z.boolean().describe('True when the work changes what a person sees'),
    request_id: requestId,
  }),
  ask_owner: z.strictObject({
    claim_id: claimId,
    question: limited(line(800), 800).describe('One question, clear without your conversation'),
    options: z
      .array(
        z.union([
          z.strictObject({
            answer: name(100),
            result: name(100).optional().describe('What follows from this answer, in a few words'),
          }),
          // The only form before version 0.3.0. A session that is still open can send it.
          name(100),
        ]),
      )
      .max(5)
      // The owner sees an answer once, so it has one result.
      .refine(
        (options) => {
          const pairs = options.map((one) =>
            typeof one === 'string' ? { answer: one, result: undefined } : one,
          );
          return pairs.every(
            ({ answer, result }) =>
              pairs.find((other) => other.answer === answer)?.result === result,
          );
        },
        { error: 'must not have two results for the same answer' },
      )
      .optional()
      .describe('Up to 5 suggested answers, each with its result'),
    request_id: requestId,
  }),
  cancel_task: z.strictObject({
    task: taskId,
    reason: reason.describe('Why nobody should do this task'),
    claim_id: claimId.optional().describe('Required when you hold the claim of this task'),
    request_id: requestId,
  }),
  comment: z.strictObject({
    task: taskId,
    text: comment.describe('Markdown'),
    claim_id: claimId.optional().describe('When you hold the claim of this task'),
    request_id: requestId,
  }),
  prepare_upload: z
    .strictObject({
      task: taskId.optional().describe('For an image of this task'),
      idea: ideaNumber
        .optional()
        .describe('For a file of this item of the Dump. Without task and idea, a new item'),
      name: fileName.describe('File name, such as board.png'),
      size: z
        .int()
        .positive()
        .max(FILE_LIMIT, 'must be at most 25,000,000 bytes')
        .describe('Size of the file in bytes'),
      claim_id: claimId.optional().describe('When you hold the claim of this task'),
    })
    .superRefine(checkUpload),
  get_file: z.strictObject({
    file: fileId.describe(
      'A number from the images of a task, or a text such as idea-file-7 from the files of an item',
    ),
  }),
  list_projects: z.strictObject({
    workspace: workspaceNumber.optional().describe('Only this workspace'),
    cursor: listCursor,
  }),
  save_project: z
    .strictObject({
      project: projectKey.optional().describe('Key of the project to edit. Without it, a new one'),
      workspace: workspaceNumber.optional().describe('Only for a new project'),
      name: projectName.optional(),
      key: projectKey.optional().describe('Only for a new project. It never changes'),
      repository: repository.nullable().optional().describe('Its https address'),
      description: projectDescription
        .nullable()
        .optional()
        .describe('Markdown. The rules of the project for its agents'),
      position: position.optional(),
      archived: z.boolean().optional(),
      request_id: requestId,
    })
    .superRefine(checkProject),
  save_workspace: z
    .strictObject({
      workspace: workspaceNumber.optional().describe('To edit it. Without it, a new one'),
      name: projectName.optional(),
      position: position.optional(),
      archived: z.boolean().optional(),
      request_id: requestId,
    })
    .superRefine(checkWorkspace),
  save_status: z
    .strictObject({
      project: projectKey,
      status: statusNumber.optional().describe('To edit it. Without it, a new one'),
      category: category.optional().describe('Only for a new status. It never changes'),
      name: statusName.optional(),
      position: position
        .optional()
        .describe('The place in its category, from 1. The first is the default'),
      request_id: requestId,
    })
    .superRefine(checkStatus),
  save_view: z
    .strictObject({
      view: viewNumber.optional().describe('To edit it. Without it, a new one'),
      ...viewFields,
      request_id: requestId,
    })
    .superRefine(checkView),
  save_milestone: z
    .strictObject({
      milestone: milestoneNumber.optional().describe('To edit it. Without it, a new one'),
      project: projectKey.optional().describe('Only for a new milestone. It never changes'),
      name: projectName.optional(),
      description: projectDescription.nullable().optional().describe('Markdown. null clears it'),
      state: z.enum(MILESTONE_STATES).optional().describe('Default: open'),
      target: dueDate.nullable().optional().describe('The target date. It replaces the horizon'),
      horizon: horizon
        .nullable()
        .optional()
        .describe('When it has no target date. It replaces one'),
      request_id: requestId,
    })
    .superRefine(checkMilestone),
  get_idea: z.strictObject({ idea: ideaNumber, cursor: listCursor }),
  annotate_idea: z
    .strictObject({
      idea: ideaNumber,
      tags: related(label).describe('Short words, as the labels of tasks. An item has up to 20'),
      note: ideaText
        .refine((value) => value !== '', 'must not be empty')
        .optional()
        .describe('Markdown, at most 30,000 characters'),
      tasks: related(taskId).describe('IDs of tasks'),
      projects: related(projectKey).describe('Keys of projects'),
      ideas: related(ideaNumber).describe('Numbers of other items'),
      request_id: requestId,
    })
    .superRefine(checkAnnotation),
  save_idea: z
    .strictObject({
      idea: ideaNumber.optional().describe('To edit it. Without it, a new one'),
      version: version
        .optional()
        .describe('The version that you read. Required to change the text or the links'),
      text: ideaText.optional().describe('Markdown, at most 30,000 characters'),
      links: links.optional().describe('The whole list, at most 20'),
      archived: z.boolean().optional().describe('True archives the item, false restores it'),
      request_id: requestId,
    })
    .superRefine(checkIdea),
  report_time: z
    .strictObject({
      from: periodDay.describe('First day, such as 2027-01-04'),
      to: periodDay.describe('Last day'),
      project: projectKey.optional(),
      cursor: z.string().min(1).max(100).optional().describe('To read the rest of an answer'),
    })
    .refine(isPeriod, NO_PERIOD),
};
export type ToolName = keyof typeof toolInputs;
export type ToolInput<Name extends ToolName> = z.output<(typeof toolInputs)[Name]>;

const keyName = z.strictObject({ name: name(40) });
const CLIENTS = ['claude', 'codex', 'antigravity', 'other'] as const;
/** The products that Docket knows how to connect. */
export type Client = (typeof CLIENTS)[number];
/** A text field of a form holds a list with commas. */
const splitList = (value: unknown): unknown =>
  typeof value === 'string'
    ? value
        .split(',')
        .map((entry) => entry.trim())
        .filter((entry) => entry !== '')
    : value;

/** An empty field of a form means that there is no value. */
const emptyAs =
  (empty: null | undefined) =>
  (value: unknown): unknown =>
    value === '' ? empty : value;
// A field of a form sends its number as a text.
const fromForm = (value: unknown): unknown =>
  typeof value === 'string' && value !== '' ? Number(value) : emptyAs(undefined)(value);
const formNumber = z.preprocess(fromForm, position.optional());

/** The filter comes as JSON in the address. What is no JSON is refused as no object. */
const fromJson = (value: unknown): unknown => {
  if (typeof value !== 'string') {
    return value;
  }
  try {
    return JSON.parse(value) as unknown;
  } catch {
    return value;
  }
};

/** Whether a text is the ID of a task, in capital or small letters. */
export const isTaskId = (value: string): boolean => taskId.safeParse(value.toUpperCase()).success;

/** Without a most, so that "Show more" reaches the last entry of each list. */
const pageLimit = z.preprocess(fromForm, z.int().positive().default(50));

/** The finished cards of each column of a board besides the first ones. */
const moreCards = z.preprocess(fromForm, z.int().nonnegative().default(0));

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const filled = (value: Record<string, unknown>): Record<string, unknown> =>
  Object.fromEntries(Object.entries(value).filter(([, field]) => field !== ''));

/** A sort in an address, which counts instead of the one that is stored. */
const sortFields = {
  sort: viewSort.shape.by.optional(),
  descending: z.enum(['true', 'false']).optional(),
};
const hasSort = (input: { sort?: unknown; descending?: unknown }): boolean =>
  input.sort !== undefined || input.descending === undefined;
const NO_SORT = { path: ['descending'], error: 'needs a sort' };

function toSort<
  Input extends { sort?: ViewSort['by'] | undefined; descending?: string | undefined },
>({
  sort,
  descending,
  ...rest
}: Input): Omit<Input, 'sort' | 'descending'> & { sort: ViewSort | undefined } {
  return {
    ...rest,
    sort: sort === undefined ? undefined : { by: sort, descending: descending === 'true' },
  };
}

/** The layouts of the calendar, and the day that its address names. */
const CALENDAR_SPANS = ['month', 'week'] as const;
export type CalendarSpan = (typeof CALENDAR_SPANS)[number];
const calendarFields = {
  span: z.enum(CALENDAR_SPANS).optional(),
  date: dueDate.optional(),
};

/** The most tasks that one change takes. */
const MOST_CHANGED = 200;
const taskList = z
  .array(taskId)
  .min(1)
  .max(MOST_CHANGED)
  .refine((ids) => new Set(ids).size === ids.length, 'must not name a task twice');

/** The filter of a form: an empty field is no value, and the labels are one text with commas. */
function fromFilterForm(value: unknown): unknown {
  if (!isObject(value)) {
    return value;
  }
  const { labels: list, due, completed, ...rest } = filled(value);
  const split = splitList(list);
  return {
    ...rest,
    ...(split === undefined || (Array.isArray(split) && split.length === 0)
      ? {}
      : { labels: split }),
    ...(due === undefined ? {} : { due: isObject(due) ? filled(due) : due }),
    ...(completed === undefined
      ? {}
      : { completed: isObject(completed) ? filled(completed) : completed }),
  };
}

/** A milestone of a form. The empty text takes it away. */
const formMilestone = (value: unknown): unknown => (value === '' ? null : fromForm(value));

const viewForm = z.strictObject({
  ...viewFields,
  filter: z.preprocess(fromFilterForm, viewFields.filter),
  sort: z.preprocess(emptyAs(null), viewFields.sort),
  group: z.preprocess(emptyAs(null), viewFields.group),
});

const IDEA_STATES = ['new', 'used', 'archived'] as const;

/** A new ID for each new thing that the browser sends. The same one makes it only once. */
const browserRequest = z.uuid().optional();

/** A drag names the thing that it was dropped at, so it is right also after other changes. */
const spotOf = (
  id: typeof taskId,
): z.ZodUnion<[z.ZodObject<{ before: typeof taskId }>, z.ZodObject<{ after: typeof taskId }>]> =>
  z.union([z.strictObject({ before: id }), z.strictObject({ after: id })], {
    error: 'must be {before} or {after}',
  });

/** Where a new task of the owner starts. Without it, in Ready. */
const startColumn = z.enum(['ready', 'backlog']);

export const webInputs = {
  update: z.strictObject({ version: z.string().max(40) }),
  settings: z.strictObject({ single_keys: z.boolean() }),
  /** The word that the answer to a change gave. */
  undo: z.strictObject({ undo: z.string().max(40) }),
  idea: z.strictObject({
    content: z
      .string()
      .transform(splitContent)
      .pipe(
        z
          .strictObject({ text: ideaText, links })
          .refine(({ text, links }) => text !== '' || links.length > 0, 'must not be empty'),
      ),
    request: browserRequest,
    /** What the owner says it belongs to. */
    project: projectKey.optional(),
  }),
  ideaProject: z.strictObject({ project: projectKey }),
  ideaEdit: z
    .strictObject({ version, text: ideaText.optional(), links: links.optional() })
    .refine(({ text, links }) => text !== undefined || links !== undefined, {
      path: ['text'],
      error: 'or links is required',
    }),
  /** The version of the item that was read. */
  ideaRestore: z.strictObject({ version }),
  /** Without a state, the new and the used items. */
  ideas: z.strictObject({ state: z.enum(IDEA_STATES).optional(), limit: pageLimit }),
  ideaTask: z.strictObject({
    title: name(200),
    project: projectKey,
    column: startColumn.optional(),
  }),
  find: z
    .strictObject({
      query: query.optional(),
      // The address has them with commas between.
      kinds: z.preprocess(
        (value) => (typeof value === 'string' ? value.split(',') : value),
        kinds.optional(),
      ),
      filter: z.preprocess(fromJson, filter.optional()),
      limit: pageLimit,
      ...sortFields,
    })
    .superRefine(checkKinds)
    .refine(hasSort, NO_SORT)
    .transform(toSort),
  choices: z.strictObject({ tasks: taskList }),
  /** The same changes for several tasks. An absent field stays, and an empty date clears it. */
  changes: z.strictObject({
    tasks: taskList,
    changes: z
      .strictObject({
        column: z.union([category, statusNumber]).optional(),
        comment: reply.optional(),
        priority: z.enum(PRIORITIES).optional(),
        due: z.preprocess((due) => (due === '' ? null : due), dueDate.nullable().optional()),
        milestone: z.preprocess(formMilestone, milestoneNumber.nullable().optional()),
      })
      .refine(
        ({ column, priority, due, milestone }) =>
          [column, priority, due, milestone].some((value) => value !== undefined),
        'must have column, priority, due or milestone',
      ),
  }),
  view: viewForm.superRefine(checkView),
  viewEdit: viewForm.refine((edit) => Object.values(edit).some((value) => value !== undefined), {
    error: 'must name at least one field',
  }),
  /** What the owner filters a board by, its columns and its sort. The lists have commas. */
  board: z
    .strictObject({
      priorities: z.preprocess(splitList, filter.shape.priorities),
      categories: z.preprocess(splitList, filter.shape.categories),
      due: z.enum([...DAY_WORDS, 'overdue', 'none']).optional(),
      claim: filter.shape.claim,
      group: z.enum(GROUPS).optional(),
      more: moreCards,
      ...sortFields,
    })
    .refine(hasSort, NO_SORT)
    .transform(toSort),
  calendar: z.strictObject(calendarFields),
  /** A drag in the calendar. A completion and tracked time have no kind here: they never move. */
  calendarMove: z.discriminatedUnion('kind', [
    z.strictObject({ kind: z.literal('due'), task: taskId, date: dueDate }),
    z.strictObject({ kind: z.literal('target'), milestone: milestoneNumber, date: dueDate }),
  ]),
  viewPage: z
    .strictObject({
      limit: pageLimit,
      more: moreCards,
      ...sortFields,
      ...calendarFields,
    })
    .refine(hasSort, NO_SORT)
    .transform(toSort),
  login: z.strictObject({ password: z.string().max(1_000) }),
  project: z.strictObject({
    workspace: z.preprocess(
      (value) => (typeof value === 'string' ? Number(value) : value),
      workspaceNumber.optional(),
    ),
    name: projectName,
    key: projectKey,
  }),
  projectEdit: z
    .strictObject({
      name: projectName.optional(),
      repository: z.preprocess(emptyAs(null), repository.nullable().optional()),
      description: projectDescription.nullable().optional(),
      position: formNumber,
      archived: z.boolean().optional(),
      // Only the owner changes this, so no tool has it (SPEC.md, R-069).
      agents_complete: z.boolean().optional(),
    })
    .refine((edit) => Object.values(edit).some((value) => value !== undefined), {
      error: 'must name at least one field',
    }),
  workspace: z.strictObject({ name: projectName }),
  workspaceEdit: z
    .strictObject({
      name: projectName.optional(),
      position: formNumber,
      archived: z.boolean().optional(),
    })
    .refine((edit) => Object.values(edit).some((value) => value !== undefined), {
      error: 'must name at least one field',
    }),
  // An empty date field of a form sends an empty text.
  newStatus: z.strictObject({ category, name: statusName, position: formNumber }),
  statusEdit: z
    .strictObject({ name: statusName.optional(), position: formNumber })
    .refine((edit) => edit.name !== undefined || edit.position !== undefined, {
      path: ['name'],
      error: 'or position is required',
    }),
  // A form sends an empty text for a time that it does not have.
  newMilestone: z
    .strictObject({
      name: projectName,
      description: projectDescription.optional(),
      target: z.preprocess(emptyAs(undefined), dueDate.optional()),
      horizon: z.preprocess(emptyAs(undefined), horizon.optional()),
    })
    .superRefine((input, context) => {
      checkMilestone({ ...input, project: true }, context);
    }),
  milestoneEdit: z
    .strictObject({
      name: projectName.optional(),
      description: projectDescription.optional(),
      state: z.enum(MILESTONE_STATES).optional(),
      target: z.preprocess(emptyAs(undefined), dueDate.optional()),
      horizon: z.preprocess(emptyAs(undefined), horizon.optional()),
    })
    .superRefine(checkWhen)
    .refine((edit) => Object.values(edit).some((value) => value !== undefined), {
      error: 'must name at least one field',
    }),
  /** The owner types the key of a project to delete it. */
  projectRemoval: z.strictObject({ key: z.string().max(100) }),
  /** Where the tasks of a removed status go. */
  statusRemoval: z.strictObject({ target: z.preprocess(fromForm, statusNumber.optional()) }),
  task: newTask.extend({
    due: z.preprocess((due) => (due === '' ? undefined : due), dueDate.optional()),
    milestone: z.preprocess(fromForm, milestoneNumber.optional()),
    column: startColumn.optional(),
  }),
  edit: z
    .strictObject({
      version: version.optional(),
      // The owner makes a task from an item. Only agents name items in an edit (R-050).
      changes: changes.omit({ ideas: true }).extend({
        due: z.preprocess((due) => (due === '' ? null : due), changes.shape.due),
        labels: z.preprocess(splitList, changes.shape.labels),
        blocked_by: z.preprocess(splitList, changes.shape.blocked_by),
        pull_requests: z.preprocess(splitList, changes.shape.pull_requests),
        status: z.preprocess(fromForm, changes.shape.status),
        milestone: z.preprocess(formMilestone, changes.shape.milestone),
      }),
    })
    .refine(hasChange, NO_CHANGE)
    .refine(hasVersion, NO_VERSION),
  answer: z
    .strictObject({
      question: z.coerce.number().int().positive(),
      text: reply,
      /** What the owner adds to a suggested answer. */
      note: reply.optional(),
    })
    .refine(({ text, note }) => space(text) + space(note ?? '') <= REPLY_SPACE, {
      path: ['note'],
      error: `must have at most ${REPLY_SPACE} characters together with the answer. A quote, a backslash or a line break counts as two`,
    }),
  sendBack: z.strictObject({ comment: reply }),
  comment: z.strictObject({ text: comment }),
  image: z.strictObject({ name: fileName }),
  /** The project is for the item that starts with this file. */
  ideaFile: z.strictObject({
    name: fileName,
    request: browserRequest,
    project: projectKey.optional(),
  }),
  ideaTag: z.strictObject({ tag: label }),
  // Local times, as the form has them. A field that is absent stays as it is.
  time: z
    .strictObject({ from: localTime.optional(), to: localTime.optional() })
    .refine(({ from, to }) => from !== undefined || to !== undefined, {
      path: ['from'],
      error: 'from or to is required',
    }),
  period: z.strictObject({ from: periodDay, to: periodDay }).refine(isPeriod, NO_PERIOD),
  project_filter: projectKey.optional(),
  move: z.strictObject({
    to: z.enum(['backlog', 'ready', 'active', 'review']),
    position: position.optional(),
  }),
  placeTask: spotOf(taskId),
  /** A move to a state, to its end or directly beside one of its tasks. */
  state: z.strictObject({ to: z.enum(TASK_STATES), beside: spotOf(taskId).optional() }),
  projectTasks: z.strictObject({
    milestone: z.preprocess(fromForm, milestoneNumber.optional()),
    /** All of Done, and not only the last ones. */
    done: z.literal('all').optional(),
  }),
  placeProject: spotOf(projectKey),
  /**
   * A category, the number of a status, or the column that only agents fill, to refuse it. A drag
   * from that column says so, because a task leaves it only for another category.
   */
  column: z.strictObject({
    from: z.literal(WAITING).optional(),
    column: z.union([category, statusNumber, z.literal(WAITING)]),
    comment: reply.optional(),
  }),
  /** The number of the claim that the owner saw as silent. */
  free: z.strictObject({ claim: z.int().positive() }),
  /** A move on a board that groups by priority. */
  group: z.strictObject({ group: z.literal('priority'), to: z.enum(PRIORITIES) }),
  cancel: z.strictObject({
    reason: z.preprocess((value) => (value === '' ? undefined : value), reason.optional()),
  }),
  keyName,
  /** Without an address, the setup has the first one. */
  newKey: keyName.extend({
    client: z.enum(CLIENTS).default('other'),
    address: z.string().max(2000).optional(),
  }),
};

export type TimeChange = z.output<typeof webInputs.time>;
export type BulkChanges = z.output<typeof webInputs.changes>['changes'];

export interface Actor {
  kind: 'owner' | 'agent' | 'system';
  /** The name of the key, for an agent only. */
  name?: string;
  /** The public number of the claim, when the agent acted with one. */
  claim?: number;
}

/** A status of a project, as a task has it. */
export interface StatusName {
  status: number;
  name: string;
}

export interface TaskRow {
  id: string;
  title: string;
  category: Category;
  status: StatusName;
  priority: Priority;
  /** A calendar day. */
  due: string | null;
  milestone: Pick<TaskMilestone, 'milestone' | 'name'> | null;
  created_by: Actor;
  /** The agent with the claim. */
  holder: Actor | null;
  /** A question waits for an answer of the owner. */
  needs_you: boolean;
  /** An unfinished task must be finished first. */
  blocked: boolean;
  /** Only the owner can do it, so it has the mark "You". */
  for_owner: boolean;
  /** The claim had no activity for two hours, so another agent may take it over. */
  stale: boolean;
  /** The whole minutes since the last sign of life of the claim. */
  silent: number | null;
  /** How many days a task that is not finished is past its due date. */
  late: number | null;
  /** When the task came into its category. */
  since: string;
  /** The whole minutes since then. */
  minutes: number;
}

/** The start and the end of each match of the query in the title of a row. */
export interface Matches {
  matches: [start: number, end: number][];
}

/** The part of a longer text around its first match. */
export interface Excerpt extends Matches {
  text: string;
}

/** A comment that has all words of the query. */
interface FoundComment extends Excerpt {
  number: number;
  task: string;
  by: Actor;
}

/** The tasks that the search shows. */
export interface FindPage {
  tasks: (TaskRow &
    Matches & {
      project_name: string;
      /** From the description, for the words that the title does not have. */
      excerpt: Excerpt | null;
    })[];
  /** All found tasks, also the ones that are not in this answer. */
  total: number;
  /** The task that the query names by its ID. */
  opens: string | null;
  /** The sort that the request asked for. */
  sort: ViewSort | null;
  /** The found milestones, at most as many as the limit, and all of them. */
  milestones: (ListedMilestone & Matches & { project_name: string })[];
  milestones_total: number;
  /** The found items of the Dump, the newest first, at most as many as the limit. */
  ideas: (IdeaRow & Matches)[];
  /** All found items that are not archived, and all archived ones. */
  ideas_total: number;
  archived_ideas_total: number;
  /** Both together. */
  all_ideas_total: number;
  /** The comments with all words, the newest first, at most as many as the limit, and all of them. */
  comments: FoundComment[];
  comments_total: number;
}

/** What an agent left for the next one. */
export interface Note {
  by: Actor;
  at: string;
  text: string;
}

export interface Comment extends Note {
  number: number;
}

export interface Image {
  /** The number of the file. */
  file: number;
  /** From the uploader, so not to trust. */
  name: string;
  type: string;
  /** In bytes. */
  size: number;
  width: number;
  height: number;
  /** An image with too many pixels has none. */
  preview: boolean;
  by: Actor;
  at: string;
}

/** Why Docket cannot read GitHub now. */
export type GitHubProblem = 'missing' | 'invalid' | 'quota' | 'unreachable';

/** `unreadable`: GitHub does not show it to Docket any more. */
export type PullState = 'open' | 'draft' | 'merged' | 'closed' | 'unreadable';
/** The result of all checks of the head commit. */
export type PullChecks = 'none' | 'running' | 'passing' | 'failing';
/** What changed after the hand-over. */
export type PullWarning = 'new_commit' | 'failing_check' | 'closed';

export interface PullRequest {
  url: string;
  /** Such as owner/repository#12. */
  name: string;
  /** From GitHub, so not to trust. */
  title: string;
  state: PullState;
  checks: PullChecks;
  /** The last commit. */
  head: string;
  /** The changed files and lines, once GitHub said it. */
  size: { files: number; added: number; removed: number } | null;
  /** The commit of the last submission. */
  submitted: string | null;
  /** The owner can remove the link of a pull request that was handed over. */
  linked: boolean;
  /** For a Done task only. */
  warnings: PullWarning[];
}

export interface Submission {
  number: number;
  /** A submission of pull requests can have none. */
  revision: string | null;
  pull_requests: { url: string; name: string; commit: string }[];
  /** Whether it can still be reviewed and handed over. */
  valid: boolean;

  note: string;
  by: Actor;
  at: string;
}

export interface Review {
  submission: number;
  reviewer: string;
  outcome: 'approve' | 'request_changes';
  findings: string[];
  by: Actor;
  at: string;
}

export interface Handover {
  summary: string;
  how_to_check: string;
  not_tested: string | null;
  /** The revision that was handed over, with its passing review. */
  revision: string | null;
  review: Review;
  by: Actor;
  at: string;
}

/** Whether the owner got a message about a question. */
export type Notification = 'waiting' | 'sent' | 'failed' | 'off';

/** An answer that an agent suggests. */
export interface Suggestion {
  answer: string;
  /** What follows from it, if the agent said it. */
  result: string | null;
}

export interface Question {
  number: number;
  by: Actor;
  at: string;
  text: string;
  options: Suggestion[];
  /** The findings of the last review, when Docket asks because of them. */
  findings: string[];
  notification: Notification;
}

/** What the owner said last about a task. */
export interface OwnerReply {
  kind: 'answer' | 'send_back';
  /** The question of an answer. */
  question?: string;
  text: string;
  /** What the owner added to an answer. */
  note?: string | null;
  at: string;
}

/** Who cancelled or reopened a task, and why. */
export interface Reasoned {
  by: Actor;
  at: string;
  reason: string;
}

/** What the owner can do with a task now, with one click. */
export type OwnerAction = 'release' | 'complete' | 'reopen';
/** What the owner can do with a task now, with a text. */
export type OwnerForm = 'send_back' | 'cancel';

/** Agents work and review, the owner runs a timer, and a task waits for the owner. */
export type TimeKind = 'working' | 'review' | 'timer' | 'waiting';
/** Whole minutes. */
export type TimeMinutes = Record<TimeKind, number>;

export interface TimeEntry {
  number: number;
  kind: TimeKind;
  by: Actor;
  from: string;
  /** An open entry goes on. */
  to: string | null;
  /** In the time zone of Docket, as a form needs it. */
  local_from: string;
  local_to: string | null;
  minutes: number;
  /** The owner can correct and delete it. */
  own: boolean;
}

/** The timer that runs now. */
export interface TimerState {
  task: string;
  title: string;
  minutes: number;
}

/** Calendar days, with the first and the last one. */
export interface Period {
  from: string;
  to: string;
}

export interface TimeReport extends Period {
  time_zone: string;
  minutes: TimeMinutes;
  projects: {
    key: string;
    name: string;
    minutes: TimeMinutes;
    tasks: { id: string; title: string; minutes: TimeMinutes }[];
  }[];
}

/** The time of the agents and the timer in a part of a period. */
interface TimeBar extends Period {
  minutes: TimeMinutes;
}

export interface TimePage extends TimeReport {
  span: 'week' | 'month' | 'dates';
  /** The one with the most time is first, also of the projects. */
  agents: { key: number; by: Actor; minutes: Pick<TimeMinutes, 'working' | 'review'> }[];
  /** The median of the waits that ended in the period, each with its whole length. */
  typical_wait: number | null;
  /** The week and the month around today, or around the first day when today is not shown. */
  week: Period;
  month: Period;
  previous: Period;
  next: Period;
  /** What each bar is, so that a long period has only some. One of more than 31 years has bars of some years. */
  bar: 'day' | 'week' | 'month' | 'year';
  bars: TimeBar[];
}

/** What takes the last change of the owner back (SPEC.md, R-078). */
export interface Undo {
  word: string;
  /** The change that it takes back. */
  text: string;
}

export interface Step {
  category: Category;
  state: 'passed' | 'current' | 'open';
  by: Actor | null;
  /** The time that the task has spent here. */
  minutes: number | null;
}

/** One field with its values as text. An empty text means that there was none. */
export interface FieldChange {
  field:
    | 'category'
    | 'status'
    | 'title'
    | 'description'
    | 'checklist'
    | 'priority'
    | 'for_owner'
    | 'labels'
    | 'due'
    | 'milestone'
    | 'blocked_by'
    | 'position'
    | 'links'
    | 'ideas'
    | 'pull_requests';
  old: string;
  new: string;
}

export interface Activity {
  /** Its place in the activity of the task, from 1. */
  number: number;
  by: Actor;
  at: string;
  text: string;
  details: string[];
  change: FieldChange | null;
  /** The number of the comment that the entry is about. */
  comment: number | null;
}

export interface ChecklistItem {
  id: number;
  text: string;
  done: boolean;
}

/** What a refused edit answers, so that nobody has to read the task again (SPEC.md, R-017). */
export interface CurrentText {
  version: number;
  title: string;
  description: string;
  checklist: ChecklistItem[];
  /** Who wrote each of them last. */
  changed_by: Record<'title' | 'description' | 'checklist', Actor>;
}

export type TaskLink = z.output<typeof link>;

// The Dump (SPEC.md, R-045 to R-049)

export type IdeaState = (typeof IDEA_STATES)[number];
type IdeaAction = 'make_task' | 'edit' | 'archive' | 'restore' | 'delete';

interface IdeaContent {
  /** Markdown. */
  text: string;
  links: TaskLink[];
}

/** What a refused edit of an item answers. */
export type CurrentIdea = IdeaContent & { version: number };

/** What a refused edit of an item answers. */
export type RefusedIdea = CurrentIdea & {
  /** Who wrote each of them last. */
  changed_by: Record<'text' | 'links', Actor>;
};

/** A link of an item with the title of its page, which comes from anywhere. */
export type IdeaLink = TaskLink & { title: string | null };

export interface IdeaRow {
  number: number;
  /** The first line with text, or else the first address. */
  line: string;
  /** The start of the text below that line, else the first address. It is Markdown. */
  excerpt: string;
  /** The number of the first image with a preview. */
  image: number | null;
  /** How many links the item has. */
  links: number;
  state: IdeaState;
  created_by: Actor;
  created_at: string;
  /** The whole minutes since then. */
  minutes: number;
  /** How many files the item has. */
  files: number;
  /** The project of a task that starts from it, when the item belongs to an active one. */
  suggested_project: string | null;
  /** The tasks that use it. */
  tasks: { id: string; title: string }[];
  /** How many tasks come after the first one. */
  more_tasks: number;
  /** The names of the projects that it belongs to. */
  projects: string[];
}

export interface IdeaList {
  ideas: IdeaRow[];
  /** All items of this state, also the ones that are not in this answer. */
  total: number;
}

/** An earlier text and its links, with who wrote them and when. */
interface IdeaVersion extends CurrentIdea {
  by: Actor;
  at: string;
}

/** A file of an item. It is an image when its type says so, and only then has a size in pixels. */
export interface IdeaFile {
  file: number;
  name: string;
  type: string;
  /** In bytes. */
  size: number;
  width: number | null;
  height: number | null;
  /** An image with too many pixels has none. */
  preview: boolean;
  by: Actor;
  at: string;
}

/** Who added a tag, a note or a relation, and when. */
export interface Added {
  by: Actor;
  at: string;
}

/** An item as the other side of a relation has it. The title is its first line. */
export type RelatedIdea = Added & { number: number; title: string; state: IdeaState };

export interface IdeaPage extends CurrentIdea {
  links: IdeaLink[];
  number: number;
  state: IdeaState;
  created_by: Actor;
  created_at: string;
  /** Who wrote the text and the links of now, and when. */
  changed_by: Actor;
  changed_at: string;
  /** What agents added, apart from the original (R-050). Each with who added it, and when. */
  tags: (Added & { tag: string })[];
  notes: (Added & { number: number; text: string })[];
  tasks: (LinkedTask & Added)[];
  projects: (Added & { key: string; name: string })[];
  ideas: RelatedIdea[];
  /** The newest first. */
  versions: IdeaVersion[];
  /** In the order in which they were added. */
  files: IdeaFile[];
  actions: IdeaAction[];
  /** The title of the page, and of a task from this item. */
  suggested_title: string;
  /** The first active project that the item belongs to. */
  suggested_project: string | null;
  /** The text without the line that is the title. */
  body: string;
  /** Its place in the list of its state, and how many are there. */
  place: { at: number; of: number };
}

/** An item as a task that is linked with it has it. */
export interface LinkedIdea extends IdeaContent {
  links: IdeaLink[];
  number: number;
  state: IdeaState;
}

/** A milestone as a task of it shows it. */
export interface TaskMilestone {
  milestone: number;
  name: string;
  state: MilestoneState;
  /** One of the two is null. */
  target: string | null;
  horizon: Horizon | null;
}

/** A milestone as the list of the projects and the search show it. */
export interface ListedMilestone extends TaskMilestone {
  project: string;
  /** The Completed tasks, out of all that are not Cancelled. */
  progress: { completed: number; total: number };
  created_by: Actor;
}

/** A milestone on the page of its project. */
export interface ProjectMilestone extends ListedMilestone {
  description: string;
  actions: 'delete'[];
}

/** Another task that this one waits for, or that waits for this one. */
export type LinkedTask = Pick<TaskRow, 'id' | 'title' | 'category' | 'status'>;

export interface Task extends TaskRow {
  project: Pick<Project, 'key' | 'name'>;
  /** Grows with each change of the title, the description or the checklist. */
  version: number;
  description: string;
  checklist: ChecklistItem[];
  checked: { done: number; total: number };
  labels: string[];
  links: TaskLink[];
  milestone: TaskMilestone | null;
  /** The milestones that it can have. */
  milestone_choices: Pick<TaskMilestone, 'milestone' | 'name' | 'state'>[];
  /** The items of the Dump that are linked with it. */
  ideas: LinkedIdea[];
  pull_requests: PullRequest[];
  blocked_by: LinkedTask[];
  blocks: LinkedTask[];
  created_at: string;
  submissions: Submission[];
  reviews: Review[];
  /** The newest first. */
  notes: Note[];
  /** The last one. */
  handover: Handover | null;
  /** The open one. */
  question: Question | null;
  owner_reply: OwnerReply | null;
  /** For a cancelled task only. */
  cancellation: Reasoned | null;
  /** For a completed task only: who completed it, and when. */
  completion: { by: Actor; at: string } | null;
  /** When an agent was the last one who took the task out of a finished category. */
  reopening: Reasoned | null;
  /**
   * Whether an agent changed the title or the description of a Done or Completed task, and
   * whether this was after the hand-over.
   */
  text_changed: 'before_handover' | 'after_handover' | null;
  /** The oldest first. */
  images: Image[];
  /** The oldest first. */
  comments: Comment[];
  /** An agent can start it now, so the owner can copy the prompt for it (SPEC.md, R-089). */
  startable: boolean;
  actions: OwnerAction[];
  forms: OwnerForm[];
  /** Where the owner can move the task. */
  moves: BoardMove[];

  time: TimeMinutes;
  /** The newest first. */
  time_entries: TimeEntry[];
  timer_runs: boolean;
  steps: Step[];

  /** The newest first. */
  activity: Activity[];
}

export interface BackupState {
  /** The time of the last complete copy. */
  at: string | null;
  /** The last try did not make a copy. */
  failed: boolean;
}

/** Why the last try did not make a copy. The text of an error can have a path, so it is a word. */
export type BackupProblem = 'no_folder' | 'not_allowed' | 'no_space' | 'damaged' | 'unknown';

/** Whether ntfy is set, and whether it took the last message. */
export type NotificationState = 'off' | 'on' | 'failed';

/** A release of Docket that is higher than the one that runs. */
export interface NewVersion {
  version: string;
  released_at: string;
  /** The address of its notes. */
  notes: string;
}

export interface VersionState {
  running: string;
  /** Since when this version runs on this data. */
  since: string;
  newer: NewVersion | null;
  /** The last good look for a new version, and whether the last one failed. */
  check: { at: string | null; failed: boolean } | null;
}

export interface UpdateView {
  /** Whether the owner can update with the button. */
  can: boolean;
  /** The version that the helper installs now. */
  running: string | null;
  /** The last try, when it did not work. */
  failed: { version: string; reason: Failure; at: string } | null;
}

export interface FinishedTask {
  id: string;
  title: string;
  /** The names of the agents that worked on it. */
  agents: string[];
  /** The time of the agents, and the one of the owner's timer. */
  minutes: { agents: number; owner: number };
}

/** A day with at least one completed task, the oldest first. */
export interface FinishedDay {
  day: string;
  tasks: FinishedTask[];
}

/** What an agent can start now, in the order of `next_task`. */
export interface Startable {
  tasks: (TaskRow & { project_name: string })[];
}

/** A task on the Plan. */
export interface PlanTask {
  id: string;
  title: string;
  /** Only Urgent and High show. */
  priority: Exclude<Priority, 'normal' | 'low'> | null;
  due: string | null;
  /** How many days it is past its due date. */
  late: number | null;
  /** The IDs of the unfinished tasks that must be finished first. */
  blocked_by: string[];
  holder: Actor | null;
  /** The whole minutes since the last sign of life of a stale claim. */
  silent: number | null;
  /** What it waits for in the flow of 0.3, until that is gone. */
  waits: 'question' | 'review' | 'accept' | null;
  /** Only the owner can do it. */
  for_owner: boolean;
  /** An agent can start it now, so the owner can copy the prompt for it (SPEC.md, R-089). */
  startable: boolean;
}

export type ProjectTask = PlanTask & { milestone: number | null };

/** The tasks of one project by state, in the order of the owner (SPEC.md, R-035). */
export interface ProjectTasks {
  key: string;
  name: string;
  archived: boolean;
  doing: ProjectTask[];
  next: ProjectTask[];
  later: ProjectTask[];
  /** The newest first. */
  done: DoneTask[];
  /** How many there are in Done. */
  done_total: number;
  milestones: ListedMilestone[];
}

export interface DoneTask {
  id: string;
  title: string;
  milestone: number | null;
  /** When it ended. */
  at: string;
  cancelled: boolean;
}

export interface PlanProject {
  key: string;
  name: string;
  milestone: Pick<ListedMilestone, 'milestone' | 'name' | 'target' | 'horizon' | 'progress'> | null;
  doing: PlanTask[];
  /** The first ones. */
  next: PlanTask[];
  /** How many more there are in Next. */
  more: number;
  later: number;
}

/** What is next in all projects that are not archived, in the order of the owner (SPEC.md, R-040). */
export interface Plan {
  /** How many tasks there are in all projects. */
  doing: number;
  next: number;
  projects: PlanProject[];
  /** The projects with no task in Doing or Next. */
  quiet: Pick<PlanProject, 'key' | 'name' | 'later'>[];
}

export interface Home {
  /** How many decisions wait for the owner. */
  waiting: number;
  /** The oldest first. */
  questions: Task[];
  /** The oldest first. */
  done: Task[];
  /** The IDs of both, in the order in which the owner decides them (SPEC.md, R-040). */
  order: string[];
  /** The tasks with a claim: the stale ones, then the oldest first. */
  working: Task[];
  claims: { total: number; stale: number };
  /** What became Completed today or in the six days before, by day (SPEC.md, R-040). */
  week: FinishedDay[];
  /** What agents cancelled in the last seven days, the oldest first. */
  cancelled: Task[];
  /** What agents reopened in the last seven days, the oldest first. */
  reopened: Task[];
  /** What agents completed in the last seven days and is still Completed, the oldest first. */
  completed: Task[];
  /** Whether the pages need a login. */
  login: boolean;
  github: GitHubProblem | null;
  /** Without a folder for the daily copies, there is no state. */
  backup: BackupState | null;
  notifications: NotificationState;
  /** How many of these three need the owner. */
  problems: number;
  version: VersionState;
  update: UpdateView;
  timer: TimerState | null;
  /** Without any task or any key that works, the page leads to the first one. */
  has_tasks: boolean;
  /** The keys that work, and the projects that are not archived. */
  counts: { keys: number; projects: number };
  /** Whether a single letter does something on the pages (SPEC.md, R-080). */
  single_keys: boolean;
}

/** The facts of this Docket, for the page About (SPEC.md, R-081). The sizes are in bytes. */
export interface About {
  version: string;
  since: string;
  zone: string;
  projects: number;
  tasks: number;
  ideas: number;
  database: number;
  files: number;
  /** What Docket asks other servers for. It always reads the titles of links in the Dump. */
  online: { github: boolean; versions: boolean; ntfy: boolean };
  /** The same facts as a text, to send with a report of a problem. */
  report: string;
}

/** What Settings says about each connection and about the access (SPEC.md, R-082). */
export interface Connections {
  github: {
    problem: GitHubProblem | null;
    /** The last time that GitHub answered, since the start of Docket. */
    read_at: string | null;
    /** The open pull requests of the tasks. */
    open: number;
  };
  /** Without a folder for the daily copies, there is no state. */
  backup:
    | (BackupState & {
        folder: string;
        /** The size of the last copy. */
        size: number | null;
        reason: BackupProblem | null;
        /** The next copy, or after a failure the next try. */
        next: string;
      })
    | null;
  notifications: NotificationState;
  login: boolean;
  /** The addresses under which Docket answers. */
  addresses: string[];
}

/** What the owner can do with a project or a workspace now. */
export type StructureAction = 'archive' | 'restore' | 'delete';

export interface Workspace {
  workspace: number;
  name: string;
  /** Its place in the list, from 1. */
  position: number;
  created_by: Actor;
  actions: StructureAction[];
}

/** A status on the page of its project. */
export interface ProjectStatus extends StatusName {
  category: Category;
  /** Its place in its category, from 1. */
  position: number;
  created_by: Actor;
  tasks: number;
  /** The last status of a category cannot be removed. */
  actions: 'delete'[];
  /** Where its tasks can go. */
  targets: StatusName[];
}

export interface Project {
  key: string;
  name: string;
  description: string;
  workspace: number;
  open_tasks: number;
  /** The tasks that wait for the owner. */
  waiting: number;
  /** The tasks in Ready without an open question. */
  ready: number;
  /** The keys that hold its tasks. */
  agents: Actor[];
  /** The open milestone that comes first. */
  next: Pick<ListedMilestone, 'milestone' | 'name' | 'target' | 'horizon' | 'progress'> | null;
}

interface ArchivedProject extends Project {
  workspace_name: string;
  /** In an archived workspace, only the workspace can be restored. */
  actions: 'restore'[];
}

export interface ProjectList {
  /** Those that are not archived, in their order, as the other lists are. */
  workspaces: Workspace[];
  projects: Project[];
  /** How many projects there are. */
  total: number;
  /** A project is archived also when its workspace is. */
  archived: { workspaces: Workspace[]; projects: ArchivedProject[] };
  /** The newest first. */
  deleted: Deletion[];
  /** Where the owner created a task last. */
  last_used: string | null;
  /** The saved views, in the order of their numbers. */
  views: Pick<SavedView, 'view' | 'name'>[];
}

/**
 * A column of a board: a category over all projects, a status on the board of one, or in the place
 * of Done the tasks that wait for the owner. On a grouped board, a priority, a label, a milestone
 * or a project key.
 */
export type ColumnId = string | number;

/** What the columns of a board are. */
export type BoardBy = 'status' | 'category' | ViewGroup;

/** A column that a card can go to now. */
export interface BoardMove {
  column: ColumnId;
  name: string;
  /** Null for a move to another priority. */
  category: Category | null;
  /** Whether the owner must say why (SPEC.md, R-027). */
  comment: boolean;
}

/** A field that is null or false is not on the card. */
export interface BoardCard {
  id: string;
  title: string;
  /** The name of its project. */
  project: string;
  milestone: string | null;
  /** Of a task with a checklist. */
  checked: { done: number; total: number } | null;
  /** The agent with the claim. */
  holder: Actor | null;
  /** The agent who handed a Done task over, or who asked the open question. */
  handed_by: Actor | null;
  /** The time in the step, while somebody works on it or it waits for the owner. */
  minutes: number | null;
  /** Null for Normal. */
  priority: Priority | null;
  due: string | null;
  /** As in a row of a task. */
  late: number | null;
  /** The minutes since the last activity of a stale claim. */
  silent: number | null;
  /** The unfinished tasks that must be finished first. */
  blocked_by: string[];
  needs_you: boolean;
  /** Whether the task waits for the owner: for an answer or for the completion. */
  waiting: boolean;
  category: Category;
  /** What a list says about the card: that it has a question, or its status. */
  state: string;
  /** Of a card whose column does not say it. */
  status: { name: string; category: Category } | null;
  moves: BoardMove[];
  /** The cards of a column are in this order. It also says where a card belongs in another one. */
  rank: number;
}

export interface BoardColumn {
  column: ColumnId;
  name: string;
  /** Null when the column does not have the tasks of one category. */
  category: Category | null;
  /** Whether its tasks wait for the owner. */
  waits: boolean;
  /** All tasks of the column, also those without a card. */
  total: number;
  /** Whether it has tasks without a card. */
  more: boolean;
  cards: BoardCard[];
}

/** What the login page needs. */
export interface LoginState {
  password_set: boolean;
  /** Whether this browser has a session. */
  logged_in: boolean;
  /** The seconds until the next try, after too many wrong passwords. */
  wait: number;
}

export interface Board {
  /** Null on the board of all projects. */
  project: { key: string; name: string; archived: boolean } | null;
  by: BoardBy;
  columns: BoardColumn[];
  /** How many tasks it has. One can be in several columns. */
  total: number;
  /** How many tasks it has without the filter. */
  all: number;
  /** Whether it has a filter. */
  filtered: boolean;
  /** How many of its tasks wait for the owner. */
  waiting: number;
  /** How many of its tasks are late. */
  late: number;
}

/** A milestone that several tasks can all get. The number null takes it away. */
interface MilestoneTarget {
  milestone: number | null;
  name: string;
}

/** Where the owner can move several tasks together, and which milestones they can get. */
export interface TaskChoices {
  columns: BoardMove[];
  milestones: MilestoneTarget[];
}

/** The tasks that a change of several changed. */
export interface ChangedTasks {
  changed: string[];
}

/** A milestone as a roadmap draws it. */
export interface RoadmapMilestone extends TaskMilestone {
  /** Of the tasks that the roadmap counts. */
  progress: ListedMilestone['progress'];
  actions: 'move'[];
}

export interface Roadmap {
  /** In the time zone of Docket. */
  today: string;
  /** The days of the time line, which has all target dates and today. */
  range: Period;
  /**
   * The open milestones with the earliest target date: how many days it is from today, or since it
   * when that is negative, how many they are, and the first two names.
   */
  next: { days: number; total: number; names: string[] } | null;
  /** The projects without a milestone, in the order of the lists. */
  without: { key: string; name: string }[];
  /** The other projects that are not archived, in the same order. */
  rows: {
    project: { key: string; name: string };
    /** By target date, then Now, Next and Later. */
    milestones: RoadmapMilestone[];
  }[];
}

/** What a day of the calendar shows, and what the owner can do with it. */
export type CalendarEntry = { project: string; project_name: string; actions: 'move'[] } & (
  | { kind: 'target'; milestone: number; name: string; state: MilestoneState }
  | {
      kind: 'due';
      task: string;
      title: string;
      category: Category;
      /** Whether it waits for the owner, as in the column "Needs you". */
      waiting: boolean;
      /** How many days it is past its date, or null. */
      late: number | null;
    }
  | { kind: 'completed'; task: string; title: string }
);

/** The tracked time of one project on one day, as the time page counts it. Without the waiting. */
export interface CalendarTime {
  key: string;
  name: string;
  minutes: Omit<TimeMinutes, 'waiting'>;
}

export interface CalendarDay {
  date: string;
  /** The targets, then the due tasks, then the completed ones. */
  entries: CalendarEntry[];
  time: CalendarTime[];
  /** The minutes of all its projects: of the agents, of the owner's timer, and of both. */
  total: { agents: number; owner: number; both: number };
}

export interface Calendar {
  /** In the time zone of Docket. */
  today: string;
  span: CalendarSpan;
  /** The day that was asked for, or else today. */
  date: string;
  /** The month or the week of that day. */
  period: Period;
  /** A day of the month or week before and after. Null where no date is left. */
  previous: string | null;
  next: string | null;
  /** Whole weeks from Monday. Null is a day that no date can have. */
  weeks: (CalendarDay | null)[][];
}

/** A saved view. It names nothing that was deleted. */
export interface SavedView {
  view: number;
  name: string;
  scope: ViewScope;
  filter: ViewFilter;
  sort: ViewSort | null;
  group: ViewGroup | null;
  layout: ViewLayout;
  created_by: Actor;
}

/** What the page of a view shows. */
/** A group of a list that has tasks. */
export interface ListGroup {
  /** What the column of the board has. Two groups can have the same name. */
  column: string;
  name: string;
  /** All tasks of the group, also the ones that are not in the answer. */
  total: number;
}

export type ViewPage = Omit<SavedView, 'layout'> & {
  /** The sort that the view has. `sort` is the one of this answer. */
  saved_sort: ViewSort | null;
  actions: 'delete'[];
  /** The statuses of the filter, with their projects, for the form of the view. */
  filter_statuses: { status: number; name: string; project: string }[];
  /** The milestones of the filter, in the same way. */
  filter_milestones: { milestone: number; name: string; project: string }[];
} & (
    | {
        layout: 'list';
        tasks: TaskRow[];
        /** Their groups, one after the other in the order of the tasks. Null without a grouping. */
        groups: ListGroup[] | null;
        /** All tasks of the view, also the ones that are not in this answer. */
        total: number;
      }
    | { layout: 'board'; by: BoardBy; columns: BoardColumn[] }
    | ({ layout: 'roadmap' } & Roadmap)
    | ({ layout: 'calendar' } & Calendar)
  );

/** All that stays of a thing that the owner deleted. */
export interface Deletion {
  number: number;
  kind: 'task' | 'milestone' | 'project' | 'workspace' | 'view' | 'idea' | 'idea_file';
  by: Actor;
  at: string;
}

export interface ProjectPage {
  key: string;
  name: string;
  workspace: { workspace: number; name: string };
  repository: string | null;
  description: string;
  position: number;
  /** Itself or through its workspace. */
  archived: boolean;
  agents_complete: boolean;
  created_by: Actor;
  actions: StructureAction[];
  /** In the order of the categories. */
  statuses: ProjectStatus[];
  /** The open ones first, by target date, then Now, Next and Later. */
  milestones: ProjectMilestone[];
  tasks: TaskRow[];
  /** The items of the Dump that agents related to it (R-050). */
  ideas: RelatedIdea[];
  /** The newest first. */
  deleted: Deletion[];
}

export interface Key {
  number: number;
  name: string;
  created_at: string;
  /** The last use, to about a minute. An older Docket did not record it. */
  used_at: string | null;
  /** The whole minutes since the last use. */
  idle: number | null;
  revoked_at: string | null;
}

export interface KeyList {
  keys: Key[];
  revoked: number;
  /** Where agents reach Docket. */
  addresses: string[];
}

/** The answer that creates a key. It is the only one that contains the key. */
export interface NewKey {
  number: number;
  name: string;
  key: string;
  client: Client;
  /** What the owner copies to connect the agent, with the key in it. */
  setup: SetupStep[];
}

export interface SetupStep {
  /** When to run it, where to put it, or what it is. */
  name: string;
  text: string;
}
