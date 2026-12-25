// The one set of schemas for MCP, the web API and the UI (SPEC.md, C-004).
import { z } from 'zod';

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

const line = (max: number): z.ZodString => z.string().trim().min(1).max(max);
const text = (max: number): z.ZodString => z.string().max(max);

const taskId = z
  .string()
  .regex(/^[A-Z][A-Z0-9]{1,9}-[1-9][0-9]{0,8}$/, 'must be a task ID such as PLEAT-42')
  .describe('Task ID, such as PLEAT-42');
const projectKey = z
  .string()
  .regex(/^[A-Z][A-Z0-9]{1,9}$/, 'must be 2 to 10 capital letters and digits, letter first')
  .describe('Project key, such as PLEAT');
const claimId = z.string().min(1).max(100).describe('The secret claim_id that next_task gave you');

const newTask = z.strictObject({
  project: projectKey,
  title: line(200),
  description: text(10_000).optional().describe('Markdown'),
});

export const toolInputs = {
  next_task: z.strictObject({}),
  get_task: z.strictObject({ task: taskId }),
  create_tasks: z.strictObject({ tasks: z.array(newTask).min(1).max(50) }),
  submit_for_review: z.strictObject({
    claim_id: claimId,
    revision: line(200).describe('Exactly what to review, such as a full commit hash'),
    note: text(1_000).optional().describe('What the reviewer must know'),
  }),
  record_review: z
    .strictObject({
      task: taskId,
      submission: z.int().positive().describe('Number of the submission that was reviewed'),
      reviewer: line(100).describe('Who did the review'),
      outcome: z.enum(['approve', 'request_changes']),
      findings: z
        .array(line(400))
        .max(20)
        .optional()
        .describe('Required with request_changes. One problem in each entry'),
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
};
export type ToolName = keyof typeof toolInputs;
export type ToolInput<Name extends ToolName> = z.output<(typeof toolInputs)[Name]>;

const keyName = z.strictObject({ name: line(40) });
export const webInputs = {
  login: z.strictObject({ password: z.string().max(1_000) }),
  project: z.strictObject({ name: line(100), key: projectKey }),
  task: newTask,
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
  created_by: Actor;
  /** The agent with the claim. */
  holder: Actor | null;
  /** When the task came into its category. */
  since: string;
  /** The whole minutes since then. */
  minutes: number;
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

/** What the owner can do with a task now. */
export type OwnerAction = 'release' | 'complete';

export interface Step {
  category: Category;
  state: 'passed' | 'current' | 'open';
  by: Actor | null;
  /** The time that the task has spent here. */
  minutes: number | null;
}

export interface Activity {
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
  handover: Handover | null;
  actions: OwnerAction[];
  steps: Step[];
  /** The newest first. */
  activity: Activity[];
}

export interface Home {
  /** How many decisions wait for the owner. */
  waiting: number;
  /** The oldest first. */
  done: Task[];
  working: TaskRow[];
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
