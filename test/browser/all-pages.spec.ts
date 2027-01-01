// Slice 18: what must be true on each page (SPEC.md, AC-044 and AC-057). Each text field of the
// tools and each upload holds an attack, long words and a mark that tells where it is shown.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { Agent, Docket, PASSWORD, type Owner } from '../support/docket.ts';
import { picture } from '../support/pictures.ts';

/** An address of each page, and a mark that it shows when it is loaded. */
const PAGES: Record<string, { path: string; mark: string }> = {
  '/': { path: '/', mark: 'create_tasks.title' },
  '/inbox': { path: '/inbox', mark: 'ask_owner.question' },
  '/waiting/:id': { path: '/waiting/HARB-1', mark: 'finish_task.summary' },
  '/work': { path: '/work', mark: 'log_progress.note' },
  '/about': { path: '/about', mark: 'This Docket' },
  '/more': { path: '/more', mark: 'save_view.name' },
  '/board': { path: '/board', mark: 'create_tasks.title' },
  '/plan': { path: '/plan', mark: 'save_milestone.name' },
  '/plan/calendar': { path: '/plan/calendar', mark: 'create_tasks.title' },
  // The addresses of before, which lead to the two above.
  '/roadmap': { path: '/roadmap', mark: 'save_milestone.name' },
  '/calendar': { path: '/calendar', mark: 'create_tasks.title' },
  '/views/:number': { path: '/views/1', mark: 'save_view.name' },
  '/search': { path: '/search?q=onerror', mark: 'create_tasks.title' },
  '/dump': { path: '/dump?state=used', mark: 'save_idea.text' },
  '/dump/:number': { path: '/dump/1', mark: 'annotate_idea.note' },
  '/projects': { path: '/projects', mark: 'save_project.name' },
  '/projects/:key/board': { path: '/projects/HARB/board', mark: 'create_tasks.title' },
  '/projects/:key': { path: '/projects/HARB', mark: 'create_tasks.title' },
  '/projects/:key/settings': { path: '/projects/HARB/settings', mark: 'save_project.description' },
  // Addresses of before
  '/projects/:key/milestones': { path: '/projects/HARB/milestones', mark: 'save_milestone.name' },
  '/tasks/:id': { path: '/tasks/HARB-1', mark: 'comment.text' },
  '/time': { path: '/time', mark: 'create_tasks.title' },
  '/settings': { path: '/settings', mark: 'key.name' },
  // Addresses of before
  '/settings/connections': { path: '/settings/connections', mark: 'Backup' },
  '/settings/archive': { path: '/settings/archive', mark: 'key.name' },
  '/keys': { path: '/keys', mark: 'key.name' },
};
/** The other tasks, which have texts of their own. */
const MORE = [
  { path: '/tasks/HARB-2', mark: 'ask_owner.question' },
  { path: '/tasks/HARB-3', mark: 'update_task.changes.title' },
  { path: '/tasks/HARB-4', mark: 'cancel_task.reason' },
  { path: '/waiting/HARB-2', mark: 'ask_owner.options.answer' },
  { path: '/views/2', mark: 'save_view.name' },
];

const VISITS = [...Object.values(PAGES), ...MORE];

/** Text fields that keep no text: secrets, repeats, searches, days and the name of a key. */
const NOT_KEPT = new Set([
  'next_task.label',
  'find.query',
  'find.filter.text',
  'find.filter.labels',
  'find.filter.created_by.name',
  'save_view.filter.created_by.name',
  'report_time.from',
  'report_time.to',
]);
const NO_TEXT = /\.(?:claim_id|request_id|cursor)$/;
/** A saved filter, which only the form of its view shows. */
const IN_FORM = { 'save_view.filter.text': 'Text', 'save_view.filter.labels': 'Labels' };

interface Schema {
  type?: string;
  const?: unknown;
  enum?: unknown;
  pattern?: string;
  format?: string;
  items?: Schema;
  properties?: Record<string, Schema>;
  anyOf?: Schema[];
  oneOf?: Schema[];
}

/** The paths of the fields that take any text, without the places in lists. */
function textFields(schema: Schema, path: string): string[] {
  const { properties = {}, items, anyOf = [], oneOf = [] } = schema;
  const isText =
    schema.type === 'string' &&
    [schema.const, schema.enum, schema.pattern, schema.format].every(
      (limit) => limit === undefined,
    );
  return [
    ...(isText ? [path] : []),
    ...[...anyOf, ...oneOf, ...(items === undefined ? [] : [items])].flatMap((part) =>
      textFields(part, path),
    ),
    ...Object.entries(properties).flatMap(([name, part]) => textFields(part, `${path}.${name}`)),
  ];
}

class Attack {
  /** The number of the mark of each field. */
  readonly marks = new Map<string, string>();

  private mark(field: string): string {
    const mark = this.marks.get(field) ?? `Q${this.marks.size + 10}Q`;
    this.marks.set(field, mark);
    return mark;
  }

  /** For a name of at most 40 characters. */
  short(field: string): string {
    return `${this.mark(field)}<img src=x onerror=hit()>`;
  }

  line(field: string): string {
    return `${this.short(field)}${'W'.repeat(60)}`;
  }

  text(field: string): string {
    return [
      this.line(field),
      '<script>hit()</script>',
      '<img src="https://evil.example/a.png" onerror="hit()">',
      '![picture](https://evil.example/b.png)',
      '[click](javascript:hit())',
      '<a href="javascript:hit()">raw</a>',
      '<iframe src="https://evil.example/"></iframe>',
      '# One\n\n##### Five\n\n###### Six\n\n**Bold** and `code`',
    ].join('\n\n');
  }
}

async function must(call: Promise<{ ok: boolean; data: unknown }>): Promise<void> {
  const { ok, data } = await call;
  expect(ok, JSON.stringify(data)).toBe(true);
}

async function start(agent: Agent, task: string): Promise<string> {
  const { ok, data } = await agent.use('start_task', { task });
  expect(ok, JSON.stringify(data)).toBe(true);
  return data.claim_id;
}

/** Writes the attack into each field. */
async function fill(docket: Docket, owner: Owner, attack: Attack): Promise<Agent> {
  const { key } = await owner.key(attack.short('key.name'));
  const agent = await Agent.connect(docket, key);
  await must(agent.use('save_workspace', { name: attack.line('save_workspace.name') }));
  await must(
    agent.use('save_project', {
      key: 'HARB',
      workspace: 2,
      name: attack.line('save_project.name'),
      description: attack.text('save_project.description'),
    }),
  );
  await must(
    agent.use('save_status', {
      project: 'HARB',
      category: 'ready',
      name: attack.short('save_status.name'),
    }),
  );
  await must(
    agent.use('save_milestone', {
      project: 'HARB',
      name: attack.line('save_milestone.name'),
      description: attack.text('save_milestone.description'),
      target: '2027-01-20',
    }),
  );
  const task = (tool: string): Record<string, unknown> => ({
    title: attack.line(`${tool}.title`),
    description: attack.text(`${tool}.description`),
    checklist: [{ text: attack.line(`${tool}.checklist.text`) }],
    labels: [attack.short(`${tool}.labels`)],
    links: [{ url: 'https://example.com/a', label: attack.line(`${tool}.links.label`) }],
    due: '2027-01-06',
    milestone: 1,
  });
  const tasks = Array.from({ length: 5 }, () => ({ project: 'HARB', ...task('create_tasks') }));
  await must(agent.use('create_tasks', { tasks }));
  for (const id of ['HARB-1', 'HARB-2', 'HARB-3']) {
    await must(agent.use('move_task', { task: id, to: 'ready' }));
  }
  await must(
    agent.use('save_view', {
      name: attack.line('save_view.name'),
      scope: { projects: ['HARB'] },
      layout: 'list',
    }),
  );
  await must(
    agent.use('save_view', {
      name: attack.line('save_view.name'),
      scope: 'all',
      layout: 'list',
      filter: {
        text: attack.short('save_view.filter.text'),
        labels: [attack.short('save_view.filter.labels')],
      },
    }),
  );

  // HARB-1 is handed over after one refused review.
  const claim = await start(agent, 'HARB-1');
  await must(
    agent.use('log_progress', {
      claim_id: claim,
      note: attack.line('log_progress.note'),
      tick: [1],
    }),
  );
  const image = await picture(60, 900);
  const name = `${attack.line('prepare_upload.name')}.png`;
  const prepared = await agent.use('prepare_upload', { task: 'HARB-1', name, size: image.length });
  expect((await docket.bytes('PUT', prepared.data.address, image)).status).toBe(201);
  for (const [submission, outcome] of ['request_changes', 'approve'].entries()) {
    await must(
      agent.use('submit_for_review', {
        claim_id: claim,
        revision: attack.line('submit_for_review.revision'),
        note: attack.line('submit_for_review.note'),
      }),
    );
    await must(
      agent.use('record_review', {
        task: 'HARB-1',
        submission: submission + 1,
        reviewer: attack.line('record_review.reviewer'),
        outcome,
        ...(outcome === 'approve' ? {} : { findings: [attack.line('record_review.findings')] }),
      }),
    );
  }
  await must(
    agent.use('finish_task', {
      claim_id: claim,
      summary: attack.text('finish_task.summary'),
      how_to_check: attack.text('finish_task.how_to_check'),
      not_tested: attack.text('finish_task.not_tested'),
      ui_change: false,
    }),
  );
  await must(agent.use('comment', { task: 'HARB-1', text: attack.text('comment.text') }));

  // HARB-2 waits for an answer, and HARB-3 has one.
  for (const id of ['HARB-2', 'HARB-3']) {
    const own = await start(agent, id);
    await must(
      agent.use('ask_owner', {
        claim_id: own,
        question: attack.line('ask_owner.question'),
        options: [
          attack.line('ask_owner.options'),
          {
            answer: attack.line('ask_owner.options.answer'),
            result: attack.line('ask_owner.options.result'),
          },
        ],
      }),
    );
    if (id === 'HARB-3') {
      const answer = { question: 1, text: attack.text('answer.text') };
      expect((await owner.post(`/api/tasks/${id}/answer`, answer)).status).toBe(200);
      const next = await start(agent, id);
      await must(
        agent.use('release_task', { claim_id: next, note: attack.line('release_task.note') }),
      );
    }
  }
  await must(
    agent.use('update_task', { task: 'HARB-3', version: 1, changes: task('update_task.changes') }),
  );
  // HARB-4 was cancelled, reopened and cancelled again.
  const cancel = { task: 'HARB-4', reason: attack.line('cancel_task.reason') };
  await must(agent.use('cancel_task', cancel));
  const reason = attack.line('move_task.reason');
  await must(agent.use('move_task', { task: 'HARB-4', to: 'ready', reason }));
  await must(agent.use('cancel_task', { ...cancel, request_id: 'again' }));

  await must(
    agent.use('save_idea', {
      text: attack.text('save_idea.text'),
      links: [{ url: 'https://example.com/b', label: attack.line('save_idea.links.label') }],
    }),
  );
  await must(
    agent.use('annotate_idea', {
      idea: 1,
      tags: [attack.short('annotate_idea.tags')],
      note: attack.text('annotate_idea.note'),
      tasks: ['HARB-1'],
      projects: ['HARB'],
    }),
  );
  const file = Buffer.from('<!doctype html><script>hit()</script>');
  const page = `${attack.line('file.name')}.html`;
  const place = await agent.use('prepare_upload', { idea: 1, name: page, size: file.length });
  expect((await docket.bytes('PUT', place.data.address, file)).status).toBe(201);
  expect((await owner.post('/api/tasks/HARB-5/start-timer')).status).toBe(200);
  // An agent still works on HARB-5.
  const note = attack.line('log_progress.note');
  await must(agent.use('move_task', { task: 'HARB-5', to: 'ready' }));
  await must(agent.use('log_progress', { claim_id: await start(agent, 'HARB-5'), note }));
  docket.advance(5);
  return agent;
}

/** A Docket with the attack in each field, and a page of its owner. */
async function open(
  page: Page,
  work: (docket: Docket, agent: Agent, attack: Attack) => Promise<void>,
): Promise<void> {
  const docket = await Docket.start();
  try {
    const attack = new Attack();
    const agent = await fill(docket, await docket.login(), attack);
    await page.goto(`${docket.origin}/login`);
    await page.getByLabel('Password').fill(PASSWORD);
    await page.getByRole('button', { name: 'Log in' }).click();
    await expect(page.getByRole('navigation', { name: 'Main' })).toBeVisible();
    await work(docket, agent, attack);
    await agent.close();
  } finally {
    await page.goto('about:blank');
    await docket.stop();
  }
}

/** Opens a page and all that is folded on it. */
async function visit(page: Page, address: string, mark: string | undefined): Promise<Locator> {
  await page.goto(address);
  const main = page.getByRole('main');
  await expect(main, address).toContainText(mark ?? 'no such mark');
  const folded = page.getByRole('button', { name: /^Unfold / });
  while ((await folded.count()) > 0) {
    await folded.first().click();
  }
  await main.evaluate((element) => {
    for (const details of element.querySelectorAll('details')) {
      details.open = true;
    }
  });
  return main;
}

/** The text of a page that has another size or weight than those of DESIGN.md. */
async function otherType(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const isPhone = matchMedia('(max-width: 800px)').matches;
    // An iPhone enlarges the page at a field with a smaller text.
    const fields = isPhone ? ['16px'] : ['13px', '15px'];
    const sizes = ['13px', '15px', isPhone ? '26px' : '30px'];
    const weights = ['430', '560', '680'];
    const found = new Set<string>();
    for (const element of document.body.querySelectorAll('*')) {
      const isField = element.matches('input, textarea, select');
      const hasText = [...element.childNodes].some(
        (node) => node instanceof Text && node.data.trim() !== '',
      );
      // The letters in the icon of an agent are part of a picture.
      if ((!isField && !hasText) || element.closest('[role="img"], script, option') !== null) {
        continue;
      }
      const { fontSize, fontWeight } = getComputedStyle(element);
      const isSearch = element.matches('.search-page input[type="search"]');
      const allowed = isSearch
        ? sizes.slice(-1)
        : isField
          ? fields
          : element.matches('kbd')
            ? ['11px']
            : sizes;
      if (!allowed.includes(fontSize) || !weights.includes(fontWeight)) {
        found.add(`${element.tagName} ${element.className} ${fontSize} ${fontWeight}`);
      }
    }
    return [...found];
  });
}

test('this list has each page of the UI', () => {
  const main = readFileSync(join(import.meta.dirname, '../../src/ui/main.tsx'), 'utf8');
  const routes = [...main.matchAll(/<Route\b[^>]*>/g)].map(([tag]) => tag);
  // The login page has no text of anybody. test/browser/owner.spec.ts checks it. The routes
  // without a path are the frame of the pages and the answer to an unknown address.
  const known = ['/login', ...Object.keys(PAGES)].map((path) => `<Route path="${path}">`);
  expect(routes.sort()).toEqual([...known, '<Route>', '<Route>'].sort());
});

test('AC-057: attack texts in each field are only text on each page', async ({ page }) => {
  const outside: string[] = [];
  let hits = 0;
  await page.exposeFunction('hit', () => hits++);
  await open(page, async (docket, agent, attack) => {
    page.on('request', (request) => {
      const url = request.url();
      if (!/^(?:data|blob):/.test(url) && !url.startsWith(docket.origin)) {
        outside.push(url);
      }
    });
    const fields = (await agent.tools())
      .flatMap(({ name, inputSchema }) => textFields(inputSchema as Schema, name))
      .map((field) => field.replace('create_tasks.tasks.', 'create_tasks.'))
      .filter((field) => !NOT_KEPT.has(field) && !NO_TEXT.test(field));
    expect(fields.length).toBeGreaterThan(30);
    expect(fields.filter((field) => !attack.marks.has(field))).toEqual([]);

    let seen = '';
    for (const { path, mark } of VISITS) {
      const main = await visit(page, docket.origin + path, attack.marks.get(mark) ?? mark);
      seen += await main.innerText();
      const active = main.locator('script, iframe, [onerror], a[href^="javascript"]');
      expect(await active.count(), path).toBe(0);
    }
    await page.goto(`${docket.origin}/views/2`);
    await page.getByRole('button', { name: 'Edit view' }).click();
    for (const [field, label] of Object.entries(IN_FORM)) {
      const input = page.getByRole('dialog').getByLabel(label, { exact: true });
      await expect(input).toHaveValue(new RegExp(attack.marks.get(field) ?? 'no such mark'));
      seen += attack.marks.get(field) ?? '';
    }
    const hidden = [...attack.marks].filter(([, mark]) => !seen.includes(mark));
    expect(hidden.map(([field]) => field)).toEqual([]);
  });
  expect(outside).toEqual([]);
  expect(hits).toBe(0);
});

for (const scheme of ['light', 'dark'] as const) {
  for (const width of [360, 1280]) {
    // In parts, so that each test ends in time on a slow machine.
    for (const part of [0, 1, 2]) {
      const visits = VISITS.filter((_, index) => index % 3 === part);
      const names = visits.map(({ path }) => path).join(' ');
      test(`AC-044: ${names} at ${width} px in ${scheme}`, async ({ page }) => {
        await page.emulateMedia({ colorScheme: scheme });
        await page.setViewportSize({ width, height: 800 });
        await open(page, async (docket, _agent, attack) => {
          const problems: string[] = [];
          for (const { path, mark } of visits) {
            await visit(page, docket.origin + path, attack.marks.get(mark) ?? mark);
            const sideways = await page.evaluate(
              () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
            );
            if (sideways > 0) {
              problems.push(`${path} scrolls sideways by ${sideways} px`);
            }
            problems.push(...(await otherType(page)).map((type) => `${path} ${type}`));
            const { violations } = await new AxeBuilder({ page })
              .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
              .analyze();
            problems.push(
              ...violations.map(({ id, nodes }) => `${path} ${id} ${nodes[0]?.html ?? ''}`),
            );
          }
          expect(problems).toEqual([]);
        });
      });
    }
  }
}
