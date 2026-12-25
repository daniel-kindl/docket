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
import { toolInputs, type Task, type ToolName } from '../shared/schemas.ts';
import type { AgentKey } from './access.ts';
import { Refusal } from './errors.ts';
import { readInput } from './input.ts';
import type { Log } from './log.ts';
import type { Rules } from './rules.ts';

const INSTRUCTIONS = `Docket holds the tasks of one owner. You take a task, do it, get it reviewed and hand it over. The owner then accepts it.

The flow:
1. next_task gives you a task and a secret claim_id. Keep the claim_id. The next steps need it.
2. Do the work as the task and the rules of the project say.
3. submit_for_review names the exact revision, such as a full commit hash.
4. Let another agent review that revision, for example a subagent with a fresh context. Do not review your own work. The reviewer reads the task with get_task and saves the result with record_review.
5. After a request for changes, fix the findings and go back to step 3. An approval counts only for the submission that was reviewed.
6. finish_task hands the task over with a summary and the steps to check it.

A task in Ready is the owner's OK to do that work. It is not an OK for what your own rules forbid, such as a merge, a release or a deployment. Leave these to the owner.

If you find other work that is worth doing, save it with create_tasks. It waits in Backlog until the owner releases it. Do not start it yourself.

Each error has a code, a message and the next useful action.`;

const DESCRIPTIONS: Record<ToolName, string> = {
  next_task:
    'Claims the oldest Ready task for you and returns it with a secret claim_id. Returns task: null when there is no work.',
  get_task:
    'Returns a task with its last submission and the last review. Use it as a reviewer, or to see the findings.',
  create_tasks:
    'Creates 1 to 50 tasks in Backlog, all or none. The owner decides which of them become Ready.',
  submit_for_review:
    'Hands in the exact revision for review and moves your task to Review. Call it again after each change.',
  record_review:
    'Saves the one review of the last submission. The reviewer must be another agent than the one who did the work.',
  finish_task: 'Hands your approved task over to the owner as Done and ends your claim.',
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

/** What an agent needs to work on a task or to review it. */
function context(task: Task): Record<string, unknown> {
  return {
    task: {
      id: task.id,
      title: task.title,
      description: task.description,
      category: task.category,
      project: task.project,
      created_by: task.created_by,
      created_at: task.created_at,
      holder: task.holder,
    },
    submission: task.submissions.at(-1) ?? null,
    review: task.reviews.at(-1) ?? null,
  };
}

function useTool(name: ToolName, input: unknown, rules: Rules, key: AgentKey): Outcome {
  switch (name) {
    case 'next_task': {
      readInput(toolInputs.next_task, input);
      const next = rules.nextTask(key);
      if (next === undefined) {
        return { data: { task: null, next: 'No task is Ready. Tell the owner and stop.' } };
      }
      return {
        data: {
          ...context(next.task),
          claim_id: next.claimId,
          next: 'Do the work. Then call submit_for_review with your claim_id and the exact revision.',
        },
        changed: { ids: [next.task.id], claim: next.claim },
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
        data: { tasks, next: 'The tasks wait in Backlog. The owner decides when they are Ready.' },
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
              : 'The holder of the task fixes the findings and calls submit_for_review again.',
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
