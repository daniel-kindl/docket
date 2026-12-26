// Fails when a skill does not fit to this version of Docket (SPEC.md, R-065 and R-066).
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import { READY_RULE } from '../src/shared/ready.ts';
import { toolInputs, type ToolName } from '../src/shared/schemas.ts';
import { TOOL_ERRORS } from './tool-errors.ts';

const root = process.argv[2] ?? process.cwd();

/** The names of all fields, and the values that a field takes from a list. */
function listWords(schema: unknown): string[] {
  if (Array.isArray(schema)) {
    return schema.flatMap(listWords);
  }
  if (typeof schema !== 'object' || schema === null) {
    return [];
  }
  return Object.entries(schema).flatMap(([key, value]: [string, unknown]) => [
    ...(key === 'properties' && typeof value === 'object' ? Object.keys(value ?? {}) : []),
    ...(key === 'enum' && Array.isArray(value) ? value.map(String) : []),
    ...listWords(value),
  ]);
}

const tools = Object.keys(toolInputs) as ToolName[];
const known = new Set<string>([
  ...tools,
  ...Object.values(TOOL_ERRORS).flat(),
  ...Object.values(toolInputs).flatMap((input) =>
    listWords(z.toJSONSchema(input, { io: 'input' })),
  ),
]);

/** What is between backticks. Markdown shows it without the spaces around it. */
const codesIn = (text: string): string[] =>
  [...text.matchAll(/`([^`\n]+)`/g)].map(([, code = '']) => code.trim());

/** An example, such as `"kinds": ["idea"]`, is input of the tool that the text named last. */
function checkExamples(text: string): string[] {
  const problems: string[] = [];
  let tool: ToolName | undefined;
  for (const code of codesIn(text)) {
    tool = tools.find((name) => name === code) ?? tool;
    if (!/^[{["]/.test(code)) {
      continue;
    }
    let example: unknown;
    try {
      example = JSON.parse(code.startsWith('{') ? code : `{${code}}`);
    } catch {
      problems.push(`the example ${code} is not a field with a value in JSON`);
      continue;
    }
    const fields: Record<string, z.ZodType> = tool === undefined ? {} : toolInputs[tool].shape;
    for (const [field, value] of Object.entries(example as object)) {
      const result = fields[field]?.safeParse(value);
      if (result?.success !== true) {
        problems.push(`${tool ?? 'no tool'} does not take the example ${code}`);
      }
    }
  }
  return problems;
}

/** The first column of the table of errors has error codes only. */
function checkTable(text: string): string[] {
  const codes = new Set<string>(Object.values(TOOL_ERRORS).flat());
  return [...text.matchAll(/^\| *` *([^`]+?) *`/gm)]
    .map(([, code]) => code ?? '')
    .filter((code) => !codes.has(code))
    .map((code) => `${code} in the table is no error code of a tool`);
}

function findProblems(name: string, version: string): string[] {
  const file = join(root, 'skills', name, 'SKILL.md');
  if (!existsSync(file)) {
    return ['SKILL.md is missing'];
  }
  const text = readFileSync(file, 'utf8');
  const problems: string[] = [];
  const head = /^---\n(.*?)\n---\n/s.exec(text)?.[1] ?? '';
  if (!new RegExp(`^name: ${name}$`, 'm').test(head)) {
    problems.push(`the name must be ${name}`);
  }
  if (!/^description: \S/m.test(head)) {
    problems.push('the description is missing');
  }
  if (/^ {2}version: (.*)$/m.exec(head)?.[1] !== version) {
    problems.push(`the version must be ${version}`);
  }
  for (const [other] of text.matchAll(/\b\d+\.\d+\.\d+(?:[-+][\w.-]*\w)?/g)) {
    if (other !== version) {
      problems.push(`it names version ${other}, but the app has ${version}`);
    }
  }
  if (!text.includes(READY_RULE)) {
    problems.push('the text of C-010 is missing');
  }
  const words = [
    ...codesIn(text).filter((code) => /^[\w-]+$/.test(code)),
    ...[...text.matchAll(/\b[a-z]+(?:_[a-z]+)+\b/g)].map(([word]) => word),
  ];
  for (const word of new Set(words)) {
    if (!known.has(word)) {
      problems.push(`the server has no tool, field or error code ${word}`);
    }
  }
  problems.push(...checkExamples(text), ...checkTable(text));
  for (const tool of tools.filter((entry) => words.includes(entry))) {
    for (const code of TOOL_ERRORS[tool]) {
      if (!text.includes(`\`${code}\``)) {
        problems.push(`${tool} can return ${code}, but the skill does not explain it`);
      }
    }
  }
  return problems;
}

const { version } = z
  .object({ version: z.string() })
  .parse(JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')));
// The skills of SPEC.md, R-065, that exist must stay. `docket-plan` comes later.
const REQUIRED = ['docket-work', 'docket-ideas'];
const names = new Set([...REQUIRED, ...readdirSync(join(root, 'skills'))]);
const problems = [...names].flatMap((name) =>
  findProblems(name, version).map((problem) => `${name}: ${problem}`),
);
if (!readFileSync(join(root, 'compose.yaml'), 'utf8').includes(`/docket:${version}\n`)) {
  problems.push(`compose.yaml: the image must have the version ${version}`);
}
for (const problem of problems) {
  console.error(problem);
}
if (problems.length > 0) {
  process.exitCode = 1;
}
