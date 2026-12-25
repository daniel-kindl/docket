// Steps of an agent that several acceptance tests use.
import type { Agent, ToolResult } from './docket.ts';

/** The code of a refused call, or `ok`. */
export function code(result: ToolResult): string {
  return result.ok ? 'ok' : result.data.error.code;
}

export async function submit(agent: Agent, claim: string): Promise<ToolResult> {
  return agent.use('submit_for_review', { claim_id: claim, revision: 'r1' });
}

export async function approve(agent: Agent, task: string, submission = 1): Promise<ToolResult> {
  return agent.use('record_review', { task, submission, reviewer: 'R', outcome: 'approve' });
}

export async function requestChanges(
  agent: Agent,
  task: string,
  submission: number,
): Promise<ToolResult> {
  return agent.use('record_review', {
    task,
    submission,
    reviewer: 'R',
    outcome: 'request_changes',
    findings: [`Finding ${submission}`],
  });
}

export async function finish(agent: Agent, claim: string): Promise<ToolResult> {
  return agent.use('finish_task', {
    claim_id: claim,
    summary: 'It works.',
    how_to_check: 'Open it.',
    ui_change: false,
  });
}

export async function takeOver(agent: Agent, task: string): Promise<ToolResult> {
  return agent.use('start_task', { task, take_over: true });
}
