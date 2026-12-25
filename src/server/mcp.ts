// The interface for agents. It has no rules of its own.
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js';
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
  type CallToolResult,
  type Tool,
} from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod';
import {
  toolInputs,
  type Note,
  type Question,
  type Task,
  type ToolName,
} from '../shared/schemas.ts';
import type { AgentKey } from './access.ts';
import { Refusal } from './errors.ts';
import { readInput } from './input.ts';
import type { Log } from './log.ts';
import type { NewClaim, Rules } from './rules.ts';

const INSTRUCTIONS = `Docket holds the tasks of one owner. You take a task, do it, get it reviewed and hand it over. The owner then accepts it.

The flow:
1. next_task gives you the most urgent task and a secret claim_id. Keep the claim_id. The next steps need it. start_task does the same for a task that you name.
2. Do the work as the task and the rules of the project say. Read the notes of earlier agents first. Save what the next agent must know with log_progress.
3. submit_for_review names the exact revision, such as a full commit hash.
4. Let another agent review that revision, for example a subagent with a fresh context. Do not review your own work. The reviewer reads the task with get_task and saves the result with record_review. If it has no access to Docket, give it the task and the revision, and record its result under its name, exactly as it said.
5. After a request for changes, fix the findings and go back to step 3. An approval counts only for the submission that was reviewed.
6. finish_task hands the task over with a summary and the steps to check it.

Several agents can work at the same time, each on its own task. Your claim is stale after two hours without a call for this task. Another agent can then take the task over with start_task and take_over. During long work, call log_progress to keep it. If you must stop, call release_task and say why.

A task in Ready is the OK to do that work, also when an agent moved it there. It is not an OK for what your own rules forbid, such as a merge, a release or a deployment. Leave these to the owner.

Some decisions belong to the owner, such as what they want, or a choice that the task does not make. Look for the answer in the task, its notes and the project first. If it is not there, call ask_owner with one clear question. Your claim ends, and the task waits for the answer. owner_reply has the last answer or comment of the owner. Read it before you start. Three requests for changes in a row also end the claim, and Docket asks the owner.

If nobody should do a task, because it is done already or makes no sense any more, call cancel_task with the reason. The owner sees it.

If you find other work that is worth doing, save it with create_tasks and continue with your own task. It waits in Backlog. When it is clear what to do and the work is wanted, move it to Ready with move_task, so that an agent can take it.

Each error has a code, a message and the next useful action.`;

const DESCRIPTIONS: Record<ToolName, string> = {
  next_task:
    'Claims the first Ready task for you and returns it with a secret claim_id. Tasks with a new reply of the owner come first, then the order is priority, due date, age. Without a Ready task, it returns task: null and the stale tasks that you can take over.',
  start_task:
    'Claims one named task and returns the same as next_task. With take_over, it continues a task whose agent was silent for two hours.',
  move_task:
    'Moves a task from Backlog to Ready, so that an agent can take it, or from Ready back to Backlog.',
  log_progress:
    'Saves a note for the next agent and keeps your claim. Without a note, it only keeps the claim.',
  release_task:
    'Gives your task back to Ready, with a note for the next agent, and ends your claim. The next agent needs a new review.',
  get_task:
    'Returns a task with its last submission, the last review and the notes of its agents, the newest first. Use it as a reviewer, or to see the findings.',
  create_tasks: 'Creates 1 to 50 tasks in Backlog, all or none. move_task makes them Ready.',
  submit_for_review:
    'Hands in the exact revision for review and moves your task to Review. Call it again after each change.',
  record_review:
    'Saves the one review of the last submission. The reviewer must be another agent than the one who did the work.',
  finish_task: 'Hands your approved task over to the owner as Done and ends your claim.',
  ask_owner:
    'Asks the owner one question that only they can decide, and ends your claim. The task waits for the answer. Then next_task returns it first, with owner_reply.',
  cancel_task:
    'Cancels a task that nobody should do, with the reason. A task that is claimed needs the claim_id of its holder. A Done task or one with an open question belongs to the owner.',
};

const TOOLS = Object.entries(toolInputs).map(([name, schema]): Tool => {
  const { $schema: _, ...inputSchema } = z.toJSONSchema(schema, { io: 'input' });
  return {
    name,
    description: DESCRIPTIONS[name as ToolName],
    inputSchema: inputSchema as Tool['inputSchema'],
  };
});

interface Outcome {
  data: Record<string, unknown>;
  /** What the log says about a change. A call without a change has none. */
  changed?: { ids: string[]; claim?: number };
}

// SPEC.md, R-015: an answer has at most 20,000 characters. The claim_id and the next step need
// some of them.
const ANSWER_LIMIT = 20_000 - 500;

/** The newest notes that fit into this many characters. */
function newestNotes(notes: Note[], limit: number): Note[] {
  let length = 0;
  const end = notes.findIndex((note) => (length += JSON.stringify(note).length + 1) > limit);
  return end === -1 ? notes : notes.slice(0, end);
}

/** Without what only the pages of the owner show. The review has the findings. */
function agentQuestion({ number, by, at, text, options }: Question): object {
  return { number, by, at, text, options };
}

/** What an agent needs to work on a task or to review it. */
function context(task: Task): Record<string, unknown> {
  const context: Record<string, unknown> = {
    task: {
      id: task.id,
      title: task.title,
      description: task.description,
      category: task.category,
      priority: task.priority,
      due: task.due,
      project: task.project,
      created_by: task.created_by,
      created_at: task.created_at,
      holder: task.holder,
      stale: task.stale,
    },
    owner_reply: task.owner_reply,
    open_question: null,
    cancellation: null,
    left_out: [],
    submission: task.submissions.at(-1) ?? null,
    review: task.reviews.at(-1) ?? null,
  };
  const room = (): number => ANSWER_LIMIT - JSON.stringify(context).length;
  // The input limits make the parts above fit. Each other one is there if it fits as well.
  const leftOut: string[] = [];
  for (const [name, part] of Object.entries({
    open_question: task.question === null ? null : agentQuestion(task.question),
    cancellation: task.cancellation,
  })) {
    if (part !== null && JSON.stringify(part).length > room()) {
      leftOut.push(name);
    } else {
      context[name] = part;
    }
  }
  context['left_out'] = leftOut;
  const notes = newestNotes(task.notes, room());
  return { ...context, notes, notes_left_out: task.notes.length - notes.length };
}

/** What a holder does next, also when it took the task over from another agent. */
function nextStep({ category, submissions, reviews, owner_reply }: Task): string {
  const last = submissions.at(-1)?.number ?? 0;
  if (category !== 'review') {
    const read = owner_reply === null ? '' : 'Read owner_reply first. ';
    return `${read}Do the work. Then call submit_for_review with your claim_id and the exact revision.`;
  }
  return reviews.at(-1)?.submission === last
    ? 'The last submission is approved. Check the work, then call finish_task with your claim_id.'
    : `Let another agent review the last submission. It calls get_task, then record_review with submission ${last}. If the work is not complete, call submit_for_review with a new revision.`;
}

function claimed({ task, claimId, claim }: NewClaim): Outcome {
  return {
    data: { ...context(task), claim_id: claimId, next: nextStep(task) },
    changed: { ids: [task.id], claim },
  };
}

function useTool(name: ToolName, input: unknown, rules: Rules, key: AgentKey): Outcome {
  switch (name) {
    case 'next_task': {
      readInput(toolInputs.next_task, input);
      const next = rules.nextTask(key);
      if (next === undefined) {
        const { tasks, total } = rules.listStale();
        const stale = tasks.map(({ id, title, category, holder }) => {
          return { id, title, category, holder };
        });
        return {
          data: {
            task: null,
            stale,
            stale_total: total,
            next:
              total === 0
                ? 'No task can be started. Tell the owner and stop.'
                : 'No task can be started. To continue one of the stale tasks, call start_task with take_over: true.',
          },
        };
      }
      return claimed(next);
    }
    case 'start_task':
      return claimed(rules.startTask(readInput(toolInputs.start_task, input), key));
    case 'move_task': {
      const move = readInput(toolInputs.move_task, input);
      rules.moveTask(move, key);
      return {
        data: {
          task: move.task,
          category: move.to,
          next:
            move.to === 'ready'
              ? 'An agent can take it now. Call start_task to do it yourself.'
              : 'It waits in Backlog. Call move_task to make it Ready again.',
        },
        changed: { ids: [move.task] },
      };
    }
    case 'log_progress': {
      const claim = rules.logProgress(readInput(toolInputs.log_progress, input), key);
      return {
        data: {
          task: claim.task,
          category: claim.category,
          next: 'Continue. The task stays yours for two hours after your last call.',
        },
        changed: { ids: [claim.task], claim: claim.number },
      };
    }
    case 'release_task': {
      const claim = rules.releaseTask(readInput(toolInputs.release_task, input), key);
      return {
        data: {
          task: claim.task,
          category: 'ready',
          next: 'Your claim has ended. Call next_task for another task.',
        },
        changed: { ids: [claim.task], claim: claim.number },
      };
    }
    case 'get_task':
      return { data: context(rules.getTask(readInput(toolInputs.get_task, input).task)) };
    case 'create_tasks': {
      const tasks = rules.createTasks(readInput(toolInputs.create_tasks, input), {
        kind: 'agent',
        key,
      });
      return {
        data: { tasks, next: 'The tasks wait in Backlog. Call move_task to make one Ready.' },
        changed: { ids: tasks.map((task) => task.id) },
      };
    }
    case 'submit_for_review': {
      const { task, claim, submission } = rules.submitForReview(
        readInput(toolInputs.submit_for_review, input),
        key,
      );
      return {
        data: {
          task,
          category: 'review',
          submission,
          next: `Let another agent review ${task}. It calls get_task, then record_review with submission ${submission}.`,
        },
        changed: { ids: [task], claim },
      };
    }
    case 'record_review': {
      const review = readInput(toolInputs.record_review, input);
      const category = rules.recordReview(review, key);
      return {
        data: {
          task: review.task,
          category,
          next:
            category === 'review'
              ? 'The holder of the task can call finish_task now.'
              : category === 'active'
                ? 'The holder of the task fixes the findings and calls submit_for_review again.'
                : 'This was the third request for changes in a row. The claim has ended, and Docket asked the owner. Stop the work on this task and call next_task for another one.',
        },
        changed: { ids: [review.task] },
      };
    }
    case 'finish_task': {
      const { task, claim } = rules.finishTask(readInput(toolInputs.finish_task, input), key);
      return {
        data: {
          task,
          category: 'done',
          next: 'The owner accepts the task. Call next_task for another one.',
        },
        changed: { ids: [task], claim },
      };
    }
    case 'ask_owner': {
      const claim = rules.askOwner(readInput(toolInputs.ask_owner, input), key);
      return {
        data: {
          task: claim.task,
          category: 'ready',
          next: 'The task waits for the owner, and your claim has ended. Call next_task for another task. After the answer, it returns this one.',
        },
        changed: { ids: [claim.task], claim: claim.number },
      };
    }
    case 'cancel_task': {
      const cancel = readInput(toolInputs.cancel_task, input);
      const claim = rules.cancelTask(cancel, key);
      return {
        data: {
          task: cancel.task,
          category: 'cancelled',
          next: 'The owner sees the reason. Call next_task for another task.',
        },
        changed: { ids: [cancel.task], ...(claim === undefined ? {} : { claim }) },
      };
    }
  }
}

function isToolName(name: string): name is ToolName {
  return Object.hasOwn(toolInputs, name);
}

function answer(data: unknown, isError = false): CallToolResult {
  return { content: [{ type: 'text', text: JSON.stringify(data) }], isError };
}

function callTool(
  name: string,
  input: unknown,
  rules: Rules,
  key: AgentKey,
  log: Log,
): CallToolResult {
  const who = { actor: 'agent', key: key.number, name: key.name } as const;
  try {
    if (!isToolName(name)) {
      throw new Refusal('not_found', 'There is no such tool.', 'Call tools/list to see the tools.');
    }
    const { data, changed } = useTool(name, input, rules, key);
    for (const id of changed?.ids ?? []) {
      log({ ...who, claim: changed?.claim, action: name, id, result: 'ok' });
    }
    return answer(data);
  } catch (error) {
    if (!(error instanceof Refusal)) {
      throw error;
    }
    const { code, message, next, task, claim } = error;
    const action = isToolName(name) ? name : 'unknown_tool';
    log({ ...who, claim, action, id: task, result: code });
    return answer({ error: { code, message, next } }, true);
  }
}

/** Answers one request. Docket keeps no MCP session, so a restart does not disturb an agent. */
export async function answerMcp(
  request: Request,
  version: string,
  rules: Rules,
  key: AgentKey,
  log: Log,
): Promise<Response> {
  const server = new McpServer(
    { name: 'docket', version },
    { capabilities: { tools: {} }, instructions: INSTRUCTIONS },
  );
  server.server.setRequestHandler(ListToolsRequestSchema, () => ({ tools: TOOLS }));
  server.server.setRequestHandler(CallToolRequestSchema, ({ params }) =>
    callTool(params.name, params.arguments ?? {}, rules, key, log),
  );
  const transport = new WebStandardStreamableHTTPServerTransport({ enableJsonResponse: true });
  await server.connect(transport);
  return transport.handleRequest(request);
}
