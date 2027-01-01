// Things of each kind, once by each maker. The text of each names its maker, such as
// "Task by Claude", so that a test can compare the two.
import { picture } from './pictures.ts';
import type { Agent, Docket, Owner } from './docket.ts';

export type Name = 'Owner' | 'Claude' | 'Codex';
export const NAMES: Name[] = ['Owner', 'Claude', 'Codex'];
/** The keys of the projects that they make. */
export const KEYS = { Owner: 'OWN', Claude: 'CLA', Codex: 'COD' };

/** HARB, HARB-1 and item 1 are of the owner, and hold parts of each maker. */
export async function makeThings(
  docket: Docket,
  owner: Owner,
  agents: ['Claude' | 'Codex', Agent][],
): Promise<void> {
  const web = async (path: string, body: unknown): Promise<unknown> => {
    const answer = await owner.post(path, body);
    if (answer.status !== 201) {
      throw new Error(`${path}: ${answer.status} ${answer.text}`);
    }
    return answer.json();
  };
  const call = async (
    agent: Agent,
    tool: string,
    input: Record<string, unknown>,
  ): Promise<unknown> => {
    const { ok, data } = await agent.use(tool, input);
    if (!ok) {
      throw new Error(`${tool}: ${JSON.stringify(data)}`);
    }
    return data;
  };
  await web('/api/workspaces', { name: 'Workspace by Owner' });
  await web('/api/projects', { name: 'Project by Owner', key: 'OWN' });
  const milestone = { name: 'Milestone by Owner', horizon: 'now' };
  await web('/api/projects/HARB/milestones', milestone);
  await owner.task('HARB', 'Task by Owner');
  await web('/api/ideas', { content: 'Idea by Owner' });
  for (const [name, agent] of agents) {
    await call(agent, 'save_workspace', { name: `Workspace by ${name}` });
    const project = { workspace: 1, name: `Project by ${name}`, key: KEYS[name] };
    await call(agent, 'save_project', project);
    const plan = { project: 'HARB', name: `Milestone by ${name}`, horizon: 'now' };
    await call(agent, 'save_milestone', plan);
    const task = { project: 'HARB', title: `Task by ${name}` };
    await call(agent, 'create_tasks', { tasks: [task] });
    await call(agent, 'save_idea', { text: `Idea by ${name}` });
  }

  // On a task and an item of the owner: HARB-1 and 1.
  const image = await picture(10, 10);
  await web('/api/tasks/HARB-1/comments', { text: 'Comment by Owner' });
  await owner.upload('HARB-1', 'by Owner.png', image);
  await web('/api/ideas/1/task', { title: 'Idea task by Owner', project: 'HARB' });
  for (const [index, [name, agent]] of agents.entries()) {
    await call(agent, 'comment', { task: 'HARB-1', text: `Comment by ${name}` });
    for (const place of [{ task: 'HARB-1' }, { idea: 1 }]) {
      const input = { ...place, name: `by ${name}.png`, size: image.length };
      const { address } = (await call(agent, 'prepare_upload', input)) as { address: string };
      await docket.bytes('PUT', address, image);
    }
    await call(agent, 'annotate_idea', {
      idea: 1,
      tags: [`by ${name}`],
      note: `Note by ${name}`,
      tasks: [`HARB-${index + 2}`],
      projects: [KEYS[name]],
      ideas: [index + 2],
    });
  }
}
