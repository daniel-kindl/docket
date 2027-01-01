// The speed of the tools with the data of R-062 (SPEC.md, AC-062). It uses only MCP and the web API.
//   node test/real/speed.ts fill <origin>      Fills an empty Docket. Takes minutes
//   node test/real/speed.ts project <origin>   Opens a project with 200 tasks and drags one
//   node test/real/speed.ts plan <origin>      Opens the Plan with 20 projects and drags a task
//   node test/real/speed.ts measure <origin>   Calls each of four tools 200 times
// In this order: `next_task` of `measure` claims the tasks that `project` shows.
// The Docket is a new one with DOCKET_LOGIN=off: never the one that holds real work.
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { chromium, type Locator, type Page } from '@playwright/test';

const PROJECTS = 10;
/** The projects that `plan` shows. It adds the ones that `fill` did not make. */
const PLANNED = 20;
const TASKS = 5_000;
const COMMENTS = 10;
const IDEAS = 1_000;
const READY = 1_000;
const CANCELLED = 2_500;
/** The tasks whose title has the word that `find` looks for. */
const FOUND = 50;
const WORD = 'lighthouse';
/** The tasks of one project, all in Next. */
const ROWS = 200;
const CALLS = 200;
/** This many of the calls of a tool must be faster than the limit. */
const FAST = 190;
const LIMIT = 300;
const PAGE_LIMIT = 2_000;

function say(line: string): void {
  process.stdout.write(`${line}\n`);
}

interface TaskRow {
  id: string;
  title: string;
}

interface Answer {
  task: TaskRow | null;
  tasks: TaskRow[];
  total: number;
  claim_id: string;
  projects: { key: string }[];
  comments: object[];
}

const [command, origin = ''] = process.argv.slice(2);

async function post(path: string, body: object): Promise<unknown> {
  const answer = await fetch(origin + path, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin },
    body: JSON.stringify(body),
  });
  if (!answer.ok) {
    throw new Error(`${path}: ${answer.status} ${await answer.text()}`);
  }
  return answer.json();
}

async function connect(): Promise<Client> {
  const name = `Speed ${new Date().toISOString()}`;
  const { key } = (await post('/api/keys', { name })) as { key: string };
  const client = new Client({ name: 'docket-speed', version: '1.0.0' });
  const transport = new StreamableHTTPClientTransport(new URL(`${origin}/mcp`), {
    requestInit: { headers: { authorization: `Bearer ${key}` } },
  });
  // The SDK's own types do not agree under exactOptionalPropertyTypes.
  await client.connect(transport);
  return client;
}

async function use(client: Client, tool: string, input: object): Promise<Answer> {
  const result = await client.callTool({ name: tool, arguments: { ...input } });
  const [content] = result.content as { text: string }[];
  if (result.isError === true || content === undefined) {
    throw new Error(`${tool}: ${content?.text ?? 'no answer'}`);
  }
  return JSON.parse(content.text) as Answer;
}

/** Runs the work for 0 to `count` - 1, a few at the same time. */
async function each(count: number, work: (index: number) => Promise<unknown>): Promise<void> {
  let next = 0;
  const worker = async (): Promise<void> => {
    while (next < count) {
      await work(next++);
    }
  };
  await Promise.all(Array.from({ length: 8 }, worker));
}

const keyOf = (index: number): string => `P${String(index).padStart(2, '0')}`;
const TEXT = 'The harbor master writes down the height of the water each hour. '.repeat(8);

async function fill(client: Client): Promise<void> {
  for (let index = 0; index <= PROJECTS; index++) {
    await post('/api/projects', { name: `Harbor ${index}`, key: keyOf(index) });
  }
  const ids: string[] = [];
  const create = async (project: string, first: number, count: number): Promise<void> => {
    const tasks = Array.from({ length: count }, (_, offset) => ({
      project,
      title: `Read tide ${first + offset}${first + offset < FOUND ? ` at the ${WORD}` : ''}`,
      description: TEXT,
      checklist: [{ text: 'The height is in the book' }],
      labels: [`pier-${(first + offset) % 20}`],
    }));
    ids.push(...(await use(client, 'create_tasks', { tasks })).tasks.map(({ id }) => id));
  };
  // Project 0 is the one that `project` opens. The others share the rest.
  for (let first = 0; first < TASKS - ROWS; first += 50) {
    await create(keyOf(1 + ((first / 50) % PROJECTS)), first, 50);
  }
  for (let first = 0; first < ROWS; first += 50) {
    await create(keyOf(0), TASKS + first, 50);
  }
  await each(READY, async (index) =>
    use(client, 'move_task', {
      task: ids[index < ROWS ? TASKS - 1 - index : FOUND + index],
      to: 'next',
    }),
  );
  // By the owner. The start page shows each task that an agent cancelled in the last 7 days.
  await each(CANCELLED, async (index) =>
    post(`/api/tasks/${ids[FOUND + READY + index]}/cancel`, { reason: 'The pier is closed.' }),
  );
  await each(TASKS * COMMENTS, async (index) =>
    use(client, 'comment', { task: ids[index % TASKS], text: `Tide ${index}. ${TEXT}` }),
  );
  await each(IDEAS, async (index) =>
    use(client, 'save_idea', { text: `Idea ${index}\n${TEXT}`, links: [] }),
  );
}

function check(isRight: boolean, what: string): void {
  if (!isRight) {
    throw new Error(`Wrong answer: ${what}`);
  }
}

async function measure(client: Client): Promise<void> {
  const backlog = await use(client, 'find', { filter: { states: ['later'] }, limit: 1 });
  check(backlog.total === TASKS - READY - CANCELLED, `${backlog.total} tasks in Later`);
  const claims = new Set<string>();
  const calls: Record<string, (index: number) => Promise<void>> = {
    get_task: async (index) => {
      const id = `${keyOf(1 + (index % PROJECTS))}-${1 + index}`;
      const { task, comments } = await use(client, 'get_task', { task: id });
      check(task?.id === id && comments.length === COMMENTS, id);
    },
    find: async () => {
      const { total, tasks } = await use(client, 'find', { query: WORD, limit: FOUND });
      // The first page. The rest of the hits would be behind the cursor.
      const right = new Set(tasks.filter(({ title }) => title.includes(WORD)).map(({ id }) => id));
      check(total === FOUND && tasks.length > 0, `${total} hits`);
      check(right.size === tasks.length, 'a task without the word, or one twice');
    },
    list_projects: async () => {
      const { projects } = await use(client, 'list_projects', {});
      const keys = new Set(projects.map(({ key }) => key));
      // `plan` adds some.
      const all = Array.from({ length: PROJECTS + 1 }, (_, index) => keyOf(index));
      check(all.every((key) => keys.has(key)) && keys.size === projects.length, 'the projects');
    },
    next_task: async () => {
      const { task, claim_id: claim } = await use(client, 'next_task', {});
      check(task !== null && !claims.has(claim), 'a new claim');
      claims.add(claim);
    },
  };
  let isFast = true;
  for (const [tool, call] of Object.entries(calls)) {
    const times: number[] = [];
    for (let index = 0; index < CALLS; index++) {
      const start = performance.now();
      await call(index);
      times.push(performance.now() - start);
    }
    times.sort((one, other) => one - other);
    const at = (place: number): string => `${Math.round(times[place - 1] ?? NaN)} ms`;
    const fast = times.filter((time) => time < LIMIT).length;
    isFast &&= fast >= FAST;
    say(
      `${tool}: ${fast} of ${CALLS} under ${LIMIT} ms, median ${at(CALLS / 2)}, number ${FAST} ${at(FAST)}, slowest ${at(CALLS)}`,
    );
  }
  if (!isFast) {
    process.exitCode = 1;
  }
}

/** Opens the page five times, each in a new browser context, so that nothing is in its cache. */
async function measurePage(
  path: string,
  what: string,
  count: number,
  find: (page: Page) => { all: Locator; rows: Locator },
): Promise<void> {
  const browser = await chromium.launch();
  for (let round = 1; round <= 5; round++) {
    const context = await browser.newContext();
    const page = await context.newPage();
    const start = performance.now();
    await page.goto(origin + path);
    const { all, rows } = find(page);
    await all.nth(count - 1).waitFor();
    const shown = performance.now() - start;
    check((await all.count()) === count, `${await all.count()} ${what}`);
    const row = rows.first();
    const id = (await row.getAttribute('data-task')) ?? '';
    check(id !== '', 'a row without its ID');
    // Not `dragTo`: it scrolls before the drag begins.
    await row.hover();
    await page.mouse.down();
    const box = await row.boundingBox();
    await page.mouse.move((box?.x ?? 0) + 12, (box?.y ?? 0) + 12, { steps: 4 });
    await rows.nth(3).hover();
    await rows.nth(3).hover();
    await page.mouse.up();
    await page
      .getByRole('status')
      .filter({ hasText: `${id} moved` })
      .waitFor();
    const dragged = performance.now() - start;
    say(
      `${path}: ${count} ${what} after ${Math.round(shown)} ms, dragged after ${Math.round(dragged)} ms`,
    );
    if (dragged >= PAGE_LIMIT) {
      process.exitCode = 1;
    }
    await context.close();
  }
  await browser.close();
}

async function measureProject(): Promise<void> {
  await measurePage(`/projects/${keyOf(0)}`, 'tasks', ROWS, (page) => {
    const rows = page.getByRole('region', { name: 'Next', exact: true }).locator('[data-task]');
    return { all: rows, rows };
  });
}

async function measurePlan(client: Client): Promise<void> {
  const { projects } = await use(client, 'list_projects', {});
  for (let index = projects.length; index < PLANNED; index++) {
    const project = keyOf(index);
    await post('/api/projects', { name: `Harbor ${index}`, key: project });
    for (let task = 0; task < 5; task++) {
      await post('/api/tasks', { project, title: `Read tide ${task}`, state: 'next' });
    }
  }
  await measurePage('/', 'projects', PLANNED, (page) => ({
    all: page.getByRole('region', { name: /^Harbor/ }),
    rows: page.getByRole('list', { name: 'Next in Harbor 0', exact: true }).locator('[data-task]'),
  }));
}

const client = await connect();
if (command === 'fill') {
  await fill(client);
} else if (command === 'measure') {
  await measure(client);
} else if (command === 'project') {
  await measureProject();
} else if (command === 'plan') {
  await measurePlan(client);
} else {
  throw new Error('Say fill, project, plan or measure, and the address of an empty Docket.');
}
await client.close();
