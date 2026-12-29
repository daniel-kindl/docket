// Slice 18: nothing of what the owner deleted is left (R-006, AC-006).
import { afterEach, beforeEach, expect, it } from 'vitest';
import { Agent, Docket, type Owner, type ToolResult } from '../support/docket.ts';

let docket: Docket;
let owner: Owner;
let claude: Agent;

beforeEach(async () => {
  docket = await Docket.start();
  owner = await docket.login();
  claude = await Agent.connect(docket, (await owner.key('Claude')).key);
});

afterEach(async () => {
  await claude.close();
  await docket.stop();
});

/** Each text that a test writes has this in it, with the place that it was written to. */
const MARKS = /zzm[a-z]+?x9/gi;
const marksIn = (text: string): string[] => [...new Set(text.match(MARKS))].sort();

/** The pages that showed the deleted things, and what they answer afterwards. */
const PAGES: [string, number][] = [
  ['/api/home', 200],
  ['/api/projects', 200],
  ['/api/ideas', 200],
  ['/api/projects/STAY', 200],
  ['/api/projects/GONE', 404],
  ['/api/tasks/STAY-1', 200],
  ['/api/tasks/STAY-2', 404],
  ['/api/ideas/1', 200],
  ['/api/ideas/2', 404],
  ['/api/views/1', 404],
];
const READS: [string, Record<string, unknown>][] = [
  ['list_projects', {}],
  ['get_task', { task: 'STAY-1' }],
  ['get_idea', { idea: 1 }],
  ['find', { kinds: ['task', 'milestone', 'idea', 'archived_idea'] }],
];

it('AC-006: leaves no text of any kind in the data, the pages and the repeated calls', async () => {
  const calls: [string, Record<string, unknown>][] = [];
  const use = async (tool: string, input: Record<string, unknown>): Promise<ToolResult['data']> => {
    const { ok, data } = await claude.use(tool, input);
    expect(ok, `${tool}: ${JSON.stringify(data)}`).toBe(true);
    calls.push([tool, input]);
    return data;
  };
  let requests = 0;
  const write = async (tool: string, input: Record<string, unknown>): Promise<ToolResult['data']> =>
    use(tool, { ...input, request_id: `r${++requests}` });
  const remove = async (path: string): Promise<void> => {
    const key = path.split('/').at(-1);
    const answer = await owner.send(
      'DELETE',
      path,
      ...(path.includes('/projects/') ? [{ key }] : []),
    );
    expect(answer.status, `${path}: ${answer.text}`).toBe(200);
  };

  await write('save_project', { workspace: 1, name: 'Stays', key: 'STAY' });
  await write('save_workspace', { name: 'zzmworkspaceoldx9' });
  await write('save_workspace', { workspace: 2, name: 'zzmworkspacex9' });
  await write('save_project', {
    workspace: 2,
    name: 'zzmprojectoldx9',
    key: 'GONE',
    description: 'zzmprojecttextoldx9',
    repository: 'https://example.com/zzmrepositoryx9',
  });
  await write('save_project', {
    project: 'GONE',
    name: 'zzmprojectx9',
    description: 'zzmprojecttextx9',
  });
  await write('save_status', { project: 'GONE', name: 'zzmstatusx9', category: 'ready' });
  await write('save_milestone', { project: 'STAY', name: 'zzmmilestoneoldx9', horizon: 'now' });
  await write('save_milestone', {
    milestone: 1,
    name: 'zzmmilestonex9',
    description: 'zzmmilestonetextx9',
  });
  await write('create_tasks', {
    tasks: [
      { project: 'STAY', title: 'Stays' },
      { project: 'STAY', title: 'zzmtitleoldx9', description: 'zzmtaskoldx9', milestone: 1 },
    ],
  });
  await write('update_task', {
    task: 'STAY-2',
    version: 1,
    changes: { title: 'zzmtitlex9', description: 'zzmtaskx9', labels: ['zzmlabelx9'] },
  });
  const stays = { task: 'STAY-1', version: 1 };
  await write('update_task', { ...stays, changes: { milestone: 1, blocked_by: ['STAY-2'] } });
  await write('comment', { task: 'STAY-1', text: 'zzmcommentx9' });
  await write('save_view', { name: 'zzmviewoldx9', scope: 'all', layout: 'list' });
  await write('save_view', { view: 1, name: 'zzmviewx9', filter: { text: 'zzmviewfilterx9' } });
  await write('save_idea', { text: 'Stays' });
  await write('save_idea', { text: 'zzmideaoldx9' });
  await write('save_idea', { idea: 2, version: 1, text: 'zzmideax9' });
  const parts = { tags: ['zzmtagx9'], note: 'zzmnotex9', tasks: ['STAY-2'], projects: ['GONE'] };
  await write('annotate_idea', { idea: 1, ...parts, ideas: [2] });
  await write('annotate_idea', { idea: 2, tags: ['zzmothertagx9'], note: 'zzmothernotex9' });

  const written = marksIn(JSON.stringify(calls));
  expect(marksIn(docket.storedBytes())).toEqual(written);
  await remove('/api/comments/1');
  await remove('/api/ideas/1/tags?tag=zzmtagx9');
  await remove('/api/ideas/notes/1');
  await remove('/api/ideas/2');
  await remove('/api/tasks/STAY-2');
  await remove('/api/views/1');
  await remove('/api/projects/STAY/milestones/1');
  await remove('/api/projects/GONE');
  await remove('/api/workspaces/2');
  expect(marksIn(docket.storedBytes())).toEqual([]);

  for (const [path, status] of PAGES) {
    const answer = await owner.get(path);
    expect([path, answer.status, marksIn(answer.text)]).toEqual([path, status, []]);
  }
  for (const query of written) {
    const { data } = await claude.use('find', { query });
    expect(data, query).toMatchObject({ total: 0 });
  }
  for (const [tool, input] of [...READS, ...calls]) {
    const { ok, data } = await claude.use(tool, input);
    expect([tool, ok, marksIn(JSON.stringify(data))]).toEqual([tool, true, []]);
  }
  expect(marksIn(docket.storedBytes())).toEqual([]);
  expect(marksIn(docket.log)).toEqual([]);
});
