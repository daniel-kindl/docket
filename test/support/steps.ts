// Steps of an agent that several acceptance tests use.
import type { Agent, ToolResult } from './docket.ts';

/** The code of a refused call, or `ok`. */
export function code(result: ToolResult): string {
  return result.ok ? 'ok' : result.data.error.code;
}

/** Ends the work on a task. With pull requests, it waits for their merge. */
export async function finish(
  agent: Agent,
  task: string,
  claim?: string,
  pulls?: string[],
): Promise<ToolResult> {
  return agent.use('finish_task', {
    task,
    ...(claim === undefined ? {} : { claim_id: claim }),
    ...(pulls === undefined ? {} : { pull_requests: pulls }),
    note: 'It works.',
  });
}

export async function takeOver(agent: Agent, task: string): Promise<ToolResult> {
  return agent.use('start_task', { task, take_over: true });
}
