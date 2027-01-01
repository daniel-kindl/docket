// Slice 4: an open page hears about each change. The browser test shows the page itself.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Agent, Docket, type LiveUpdates, type Owner } from '../support/docket.ts';

let docket: Docket;
let owner: Owner;

beforeEach(async () => {
  docket = await Docket.start();
  owner = await docket.login();
});

afterEach(async () => {
  await docket.stop();
});

const messages = (live: LiveUpdates): number => live.text().match(/^data:/gm)?.length ?? 0;

/** Runs a change and expects that the page hears about it. */
async function hears(live: LiveUpdates, change: () => Promise<unknown>): Promise<void> {
  const before = messages(live);
  await change();
  await expect.poll(() => messages(live), { timeout: 2_000 }).toBeGreaterThan(before);
}

describe('AC-042 in part: live updates', () => {
  it('tell each open page about each change, without its content', async () => {
    const pages = [await owner.live(), await (await docket.login()).live()];
    for (const live of pages) {
      expect(live.status).toBe(200);
      let agent: Agent | undefined;
      const suffix = pages.indexOf(live);
      await hears(live, async () => {
        agent = await Agent.connect(docket, (await owner.key(`Marker ${suffix}`)).key);
      });
      await hears(live, async () => owner.project('Marker', `HARB${suffix}`));
      await hears(live, async () => owner.task(`HARB${suffix}`, 'Marker'));
      const claim = { claim_id: '' };
      await hears(live, async () => {
        const started = await agent?.use('start_task', { task: `HARB${suffix}-1` });
        claim.claim_id = started?.data.claim_id ?? '';
      });
      await hears(live, async () => agent?.use('log_progress', { ...claim, note: 'Marker' }));
      const task = `HARB${suffix}-1`;
      const finished = { task, ...claim, note: 'Marker' };
      await hears(live, async () => agent?.use('finish_task', finished));
      await hears(live, async () => owner.post(`/api/tasks/${task}/state`, { to: 'next' }));
      expect(live.text()).not.toMatch(/marker|harb|clm_|dkt_/i);
    }
  });

  it('say nothing about a read or a refused change', async () => {
    const live = await owner.live();
    const agent = await Agent.connect(docket, (await owner.key('Claude')).key);
    await owner.project('Harbor', 'HARB');
    const id = await owner.task('HARB', 'A task');
    // The key, its first use, the project and the task.
    await expect.poll(() => messages(live), { timeout: 2_000 }).toBeGreaterThanOrEqual(4);
    const before = messages(live);
    await agent.use('get_task', { task: id });
    await agent.use('cancel_task', { task: id, reason: '' });
    await agent.use('move_task', { task: id, to: 'ready' });
    await owner.get('/api/home');
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(messages(live)).toBe(before);
  });

  it('need a session and end with it', async () => {
    const stranger = await docket.call('/api/events');
    expect(stranger.status).toBe(401);
    const other = await docket.login();
    const [mine, theirs] = [await owner.live(), await other.live()];
    await owner.post('/api/logout');
    await expect.poll(() => mine.isOpen()).toBe(false);
    expect(theirs.isOpen()).toBe(true);
    expect(docket.command(['set-password'], 'another long password\n').status).toBe(0);
    await expect.poll(() => theirs.isOpen(), { timeout: 10_000 }).toBe(false);
  });

  it('do not keep the server from stopping', async () => {
    const live = await owner.live();
    const start = Date.now();
    await docket.restart();
    expect(Date.now() - start).toBeLessThan(4_000);
    expect(live.isOpen()).toBe(false);
    expect((await owner.live()).status).toBe(200);
  });
});
