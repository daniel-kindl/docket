// The one set of schemas for MCP, the web API and the UI (SPEC.md, C-004).
import { z } from 'zod';

export type Category =
  'backlog' | 'ready' | 'active' | 'review' | 'done' | 'completed' | 'cancelled';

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
const reply = limited(line(1_200), 1_200);

// Ten findings of 400 characters, with the quotes and commas around them.
const FINDINGS_SPACE = 4_100;

const newTask = z.strictObject({
  project: projectKey,
  title: name(200),
  description: limited(text(10_000), 10_000).optional().describe('Markdown'),
  priority: z.enum(PRIORITIES).optional().describe('Default: normal'),
  due: dueDate.optional(),
});

export const toolInputs = {
  next_task: z.strictObject({}),
  get_task: z.strictObject({ task: taskId }),
  create_tasks: z.strictObject({ tasks: z.array(newTask).min(1).max(50) }),
  start_task: z.strictObject({
    task: taskId,
    take_over: z.boolean().optional().describe('True to take a task from a stale claim'),
  }),
  move_task: z.strictObject({ task: taskId, to: z.enum(['backlog', 'ready']) }),
  log_progress: z.strictObject({
    claim_id: claimId,
    note: note
      .optional()
      .describe('What the next agent must know. Without it, the claim stays yours'),
  }),
  release_task: z.strictObject({
    claim_id: claimId,
    note: note.describe('Why you stop, and what the next agent must know'),
  }),
  submit_for_review: z.strictObject({
    claim_id: claimId,
    revision: name(200).describe('Exactly what to review, such as a full commit hash'),
    note: limited(text(1_000), 1_000).optional().describe('What the reviewer must know'),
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
    })
    .refine((review) => review.outcome === 'approve' || (review.findings ?? []).length > 0, {
      path: ['findings'],
      error: 'is required with request_changes',
    }),
  finish_task: z.strictObject({
    claim_id: claimId,
    summary: line(4_000).describe('Markdown. What changed, for the owner'),
    how_to_check: line(4_000).describe('Markdown. The steps with which the owner can check it'),
    ui_change: z.boolean().describe('True when the work changes what a person sees'),
  }),
  ask_owner: z.strictObject({
    claim_id: claimId,
    question: limited(line(800), 800).describe('One question, clear without your conversation'),
    options: z.array(name(100)).max(5).optional().describe('Up to 5 suggested answers'),
  }),
  cancel_task: z.strictObject({
    task: taskId,
    reason: reason.describe('Why nobody should do this task'),
    claim_id: claimId.optional().describe('Required when you hold the claim of this task'),
  }),
};
export type ToolName = keyof typeof toolInputs;
export type ToolInput<Name extends ToolName> = z.output<(typeof toolInputs)[Name]>;

const keyName = z.strictObject({ name: name(40) });
export const webInputs = {
  login: z.strictObject({ password: z.string().max(1_000) }),
  project: z.strictObject({ name: name(100), key: projectKey }),
  // An empty date field of a form sends an empty text.
  task: newTask.extend({
    due: z.preprocess((due) => (due === '' ? undefined : due), dueDate.optional()),
  }),
  answer: z.strictObject({ question: z.coerce.number().int().positive(), text: reply }),
  sendBack: z.strictObject({ comment: reply }),
  cancel: z.strictObject({
    reason: z.preprocess((value) => (value === '' ? undefined : value), reason.optional()),
  }),
  keyName,
};

export interface Actor {
  kind: 'owner' | 'agent' | 'system';
  /** The name of the key, for an agent only. */
  name?: string;
  /** The public number of the claim, when the agent acted with one. */
  claim?: number;
}

export interface TaskRow {
  id: string;
  title: string;
  category: Category;
  priority: Priority;
  /** A calendar day. */
  due: string | null;
  created_by: Actor;
  /** The agent with the claim. */
  holder: Actor | null;
  /** A question waits for an answer of the owner. */
  needs_you: boolean;
  /** The claim had no activity for two hours, so another agent may take it over. */
  stale: boolean;
  /** When the task came into its category. */
  since: string;
  /** The whole minutes since then. */
  minutes: number;
}

/** What an agent left for the next one. */
export interface Note {
  by: Actor;
  at: string;
  text: string;
}

export interface Submission {
  number: number;
  revision: string;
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
  /** The revision that was handed over, with its passing review. */
  revision: string;
  review: Review;
  by: Actor;
  at: string;
}

/** Whether the owner got a message about a question. */
export type Notification = 'waiting' | 'sent' | 'failed' | 'off';

export interface Question {
  number: number;
  by: Actor;
  at: string;
  text: string;
  options: string[];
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
  at: string;
}

export interface Cancellation {
  by: Actor;
  at: string;
  reason: string;
}

/** What the owner can do with a task now, with one click. */
export type OwnerAction = 'release' | 'complete' | 'reopen';
/** What the owner can do with a task now, with a text. */
export type OwnerForm = 'send_back' | 'cancel';

export interface Step {
  category: Category;
  state: 'passed' | 'current' | 'open';
  by: Actor | null;
  /** The time that the task has spent here. */
  minutes: number | null;
}

export interface Activity {
  /** Its place in the activity of the task, from 1. */
  number: number;
  by: Actor;
  at: string;
  text: string;
  details: string[];
}

export interface Task extends TaskRow {
  project: { key: string; name: string };
  description: string;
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
  cancellation: Cancellation | null;
  actions: OwnerAction[];
  forms: OwnerForm[];
  steps: Step[];
  /** The newest first. */
  activity: Activity[];
}

export interface Home {
  /** How many decisions wait for the owner. */
  waiting: number;
  /** The oldest first. */
  questions: Task[];
  /** The oldest first. */
  done: Task[];
  working: TaskRow[];
  /** What agents cancelled in the last seven days, the newest first. */
  cancelled: Task[];
}

export interface Project {
  key: string;
  name: string;
  open_tasks: number;
}

export interface ProjectPage {
  key: string;
  name: string;
  tasks: TaskRow[];
}

export interface Key {
  number: number;
  name: string;
  created_at: string;
  revoked_at: string | null;
}

/** The answer that creates a key. It is the only one that contains the key. */
export interface NewKey {
  number: number;
  name: string;
  key: string;
}
