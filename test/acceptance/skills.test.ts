// The build check of the skills (SPEC.md, R-065 and R-066), with a wrong example of each kind.
import { spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { Agent, Docket } from '../support/docket.ts';

const ROOT = join(import.meta.dirname, '../..');
const SKILL = 'skills/docket-work/SKILL.md';
const version = (
  JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')) as { version: string }
).version;

let folder: string;

beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), 'docket-skills-'));
  for (const name of ['package.json', 'compose.yaml', 'skills']) {
    cpSync(join(ROOT, name), join(folder, name), { recursive: true });
  }
});

afterEach(() => {
  rmSync(folder, { recursive: true });
});

function check(): { status: number | null; stderr: string } {
  return spawnSync(process.execPath, [join(ROOT, 'scripts/skills.ts'), folder], {
    encoding: 'utf8',
  });
}

function edit(file: string, change: (text: string) => string): void {
  const path = join(folder, file);
  const old = readFileSync(path, 'utf8');
  const text = change(old);
  expect(text).not.toBe(old);
  writeFileSync(path, text);
}

it('accepts the skills of this repository', () => {
  expect(check()).toMatchObject({ status: 0, stderr: '' });
});

it.each([
  ['another version', (text: string) => text.replaceAll(version, '9.9.9'), '9.9.9'],
  ['an unknown tool', (text: string) => `${text}\nCall \`sail_ship\`.\n`, 'sail_ship'],
  ['an unknown input field', (text: string) => `${text}\nSend \`harbor\`.\n`, 'harbor'],
  ['an unknown error code', (text: string) => `${text}\nOn \`ship_lost\`, stop.\n`, 'ship_lost'],
  [
    'a missing error code of a tool that it uses',
    (text: string) => text.replaceAll('`claim_ended`', 'the end of the claim'),
    'claim_ended',
  ],
  [
    'the code of a tool that it did not use before',
    (text: string) => `${text}\nCall \`create_tasks\`.\n`,
    'cycle',
  ],
  [
    'a missing C-010',
    (text: string) => text.replace(/A task in Ready is the OK to do that work/, 'Work'),
    'C-010',
  ],
  ['another name', (text: string) => text.replace('name: docket-work', 'name: work'), 'name'],
  ['no description', (text: string) => text.replace(/^description: .*$/m, ''), 'description'],
])('AC-065, AC-066: the build fails for a skill with %s', (_, change, problem) => {
  edit(SKILL, change);
  const { status, stderr } = check();
  expect(status).toBe(1);
  expect(stderr).toContain('docket-work');
  expect(stderr).toContain(problem);
});

const IDEAS = 'skills/docket-ideas/SKILL.md';

it.each([
  ['another version', (text: string) => text.replaceAll(version, '9.9.9'), '9.9.9'],
  ['an unknown tool', (text: string) => `${text}\nCall \`sail_ship\`.\n`, 'sail_ship'],
  ['an unknown input field', (text: string) => `${text}\nSend \`harbor\`.\n`, 'harbor'],
  [
    'an unknown input field in an example',
    (text: string) => text.replaceAll('"kinds":', '"harbor":'),
    'harbor',
  ],
  [
    'the field ideaKinds in an example',
    (text: string) => text.replaceAll('"kinds":', '"ideaKinds":'),
    'ideaKinds',
  ],
  [
    'the field kinds2 in an example',
    (text: string) => text.replaceAll('"kinds":', '"kinds2":'),
    'kinds2',
  ],
  [
    'the field Kinds in an example',
    (text: string) => text.replaceAll('"kinds":', '"Kinds":'),
    'Kinds',
  ],
  [
    'the field item-kinds in an example',
    (text: string) => text.replaceAll('"kinds":', '"item-kinds":'),
    'item-kinds',
  ],
  [
    'the field ideaKinds in the text',
    (text: string) => `${text}\nSend \`ideaKinds\`.\n`,
    'ideaKinds',
  ],
  ['the field kinds2 in the text', (text: string) => `${text}\nSend \`kinds2\`.\n`, 'kinds2'],
  [
    'an unknown field in an example with spaces around it',
    (text: string) => text.replaceAll('`"kinds": ["idea"]`', '` "harbor": ["idea"] `'),
    'harbor',
  ],
  ['a name with spaces around it', (text: string) => `${text}\nSend \` harbor \`.\n`, 'harbor'],
  [
    'a field with a space in an example',
    (text: string) => text.replaceAll('"kinds":', '"item kinds":'),
    'item kinds',
  ],
  [
    'a value with a space in an example',
    (text: string) => text.replaceAll('["idea"]', '["archived idea"]'),
    'archived idea',
  ],
  [
    'an error code as a field',
    (text: string) => text.replaceAll('"kinds":', '"invalid_input":'),
    '"invalid_input"',
  ],
  [
    'the field of another tool in an example',
    (text: string) => text.replaceAll('"kinds":', '"tags":'),
    '"tags"',
  ],
  [
    'a field as a value in an example',
    (text: string) => text.replaceAll('["idea"]', '["tags"]'),
    '["tags"]',
  ],
  [
    'a value that is no list in an example',
    (text: string) => text.replaceAll('["idea"]', '"idea"'),
    '"kinds": "idea"',
  ],
  ['an example that is no JSON', (text: string) => text.replaceAll('["idea"]', '[idea]'), '[idea]'],
  [
    'a field as an error code',
    (text: string) => text.replaceAll('| `cycle` ', '| `tags` '),
    'tags in the table',
  ],
  [
    'a longer version',
    (text: string) => text.replace(`version: ${version}`, `version: ${version}-beta`),
    'version',
  ],
  [
    'the name item-kinds in the text',
    (text: string) => `${text}\nSend \`item-kinds\`.\n`,
    'item-kinds',
  ],
  ['the name _kinds in the text', (text: string) => `${text}\nSend \`_kinds\`.\n`, '_kinds'],
  [
    'the name ship-lost in the text',
    (text: string) => `${text}\nSend \`ship-lost\`.\n`,
    'ship-lost',
  ],
  [
    'an unknown value in an example',
    (text: string) => text.replaceAll('["idea"]', '["vessel"]'),
    'vessel',
  ],
  ['an unknown error code', (text: string) => `${text}\nOn \`ship_lost\`, stop.\n`, 'ship_lost'],
  [
    'a missing error code of a tool that it uses',
    (text: string) => text.replaceAll('`version_conflict`', 'a conflict'),
    'version_conflict',
  ],
  [
    'the code of a tool that it did not use before',
    (text: string) => `${text}\nCall \`start_task\`.\n`,
    'not_startable',
  ],
  [
    'a missing C-010',
    (text: string) => text.replace(/A task in Ready is the OK to do that work/, 'Work'),
    'C-010',
  ],
  ['another name', (text: string) => text.replace('name: docket-ideas', 'name: ideas'), 'name'],
  ['no description', (text: string) => text.replace(/^description: .*$/m, ''), 'description'],
])('AC-065, AC-066: the build fails for docket-ideas with %s', (_, change, problem) => {
  edit(IDEAS, change);
  const { status, stderr } = check();
  expect(status).toBe(1);
  expect(stderr).toContain('docket-ideas');
  expect(stderr).toContain(problem);
});

it('AC-066: a word between two pieces of code is no name', () => {
  edit(IDEAS, (text) => `${text}\nRun \`curl -T file\` and \`curl -I file\`.\n`);
  expect(check()).toMatchObject({ status: 0, stderr: '' });
});

it('AC-066: an example can have free text', () => {
  edit(IDEAS, (text) => `${text}\nCall \`find\` with \`"query": "harbor lights"\`.\n`);
  expect(check()).toMatchObject({ status: 0, stderr: '' });
});

it.each(['docket-work', 'docket-ideas'])('AC-065: the build fails without %s', (name) => {
  rmSync(join(folder, 'skills', name), { recursive: true });
  const { status, stderr } = check();
  expect(status).toBe(1);
  expect(stderr).toContain(`${name}: SKILL.md is missing`);
});

it('AC-066: the build fails when the app has another version than the rest', () => {
  edit('package.json', (text) => text.replace(`"version": "${version}"`, '"version": "9.9.9"'));
  const { status, stderr } = check();
  expect(status).toBe(1);
  expect(stderr).toContain('docket-work');
  expect(stderr).toContain('compose.yaml');
});

it('fails for a folder without a skill', () => {
  mkdirSync(join(folder, 'skills/docket-empty'));
  const { status, stderr } = check();
  expect(status).toBe(1);
  expect(stderr).toContain('docket-empty');
});

it('AC-066: the server instructions name the version, and have the same C-010 as the skill', async () => {
  const docket = await Docket.start();
  try {
    const agent = await Agent.connect(docket, (await (await docket.login()).key('Claude')).key);
    expect(agent.instructions).toContain(`Docket ${version}`);
    const sentence = /A task in Ready is the OK to do that work[^\n]*/;
    const inSkill = sentence.exec(readFileSync(join(ROOT, SKILL), 'utf8'))?.[0];
    expect(inSkill).toBeDefined();
    expect(sentence.exec(agent.instructions)?.[0]).toBe(inSkill);
  } finally {
    await docket.stop();
  }
});
