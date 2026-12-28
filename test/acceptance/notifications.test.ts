// Slice 4: one notification for each question, without any content.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Home } from '../../src/shared/schemas.ts';
import { Agent, Docket, SECURE_ORIGIN, type Owner } from '../support/docket.ts';
import { FakeNtfy, TOPIC } from '../support/ntfy.ts';
import { requestChanges, submit } from '../support/steps.ts';

let ntfy: FakeNtfy;
let docket: Docket;
let owner: Owner;
let claude: Agent;

async function open(env: Record<string, string>): Promise<void> {
  docket = await Docket.start({ env });
  owner = await docket.login();
  claude = await Agent.connect(docket, (await owner.key('Claude')).key);
  await owner.project('Marker project', 'HARB');
}

beforeEach(async () => {
  ntfy = await FakeNtfy.start();
});

afterEach(async () => {
  await docket.stop();
  await ntfy.stop();
});

async function ask(): Promise<string> {
  const id = await owner.task('HARB', 'Marker title');
  const { claim_id: claim } = (await claude.use('start_task', { task: id })).data;
  await claude.use('ask_owner', { claim_id: claim, question: 'Marker question?' });
  return id;
}

async function state(id: string): Promise<unknown> {
  const task = (await owner.get(`/api/tasks/${id}`)).json() as {
    question: { notification: string } | null;
  };
  return task.question?.notification;
}

const settle = async (): Promise<unknown> => new Promise((resolve) => setTimeout(resolve, 1_500));

describe('AC-052', () => {
  it('sends the ID and the link on the HTTPS address, once, for each kind of question', async () => {
    await open(ntfy.env);
    const asked = await ask();
    await expect.poll(async () => state(asked)).toBe('sent');
    const failed = await owner.task('HARB', 'Marker title');
    const { claim_id: claim } = (await claude.use('start_task', { task: failed })).data;
    for (const submission of [1, 2, 3]) {
      expect(ntfy.messages).toHaveLength(1);
      await submit(claude, claim);
      await requestChanges(claude, failed, submission);
    }
    await expect.poll(async () => state(failed)).toBe('sent');
    await settle();
    expect(ntfy.messages).toHaveLength(2);
    for (const [index, id] of [asked, failed].entries()) {
      const message = ntfy.messages[index];
      expect(message).toMatchObject({ method: 'POST', path: `/${TOPIC}` });
      expect(message?.headers['click']).toBe(`${SECURE_ORIGIN}/tasks/${id}`);
      expect(message?.body).toBe(`${id} needs you`);
      expect(JSON.stringify(message)).not.toMatch(/marker (title|question|project)|finding/i);
    }
  });

  it('tries three times, keeps the question and shows the failure', async () => {
    await open(ntfy.env);
    ntfy.answers = [500, 302, 403];
    const id = await ask();
    expect(await state(id)).toBe('waiting');
    await expect.poll(async () => state(id), { timeout: 10_000 }).toBe('failed');
    await settle();
    expect(ntfy.messages.map((message) => message.path)).toEqual(Array(3).fill(`/${TOPIC}`));
    const home = await owner.get('/api/home');
    expect(home.json()).toMatchObject({
      waiting: 1,
      questions: [{ id, question: { notification: 'failed' } }],
    });
    // AC-059 in part: the address is a secret.
    expect(home.text + docket.log).not.toContain(TOPIC);
    expect(docket.log).toMatch(
      /"actor":"system","action":"notify","id":"HARB-1","result":"failed"/,
    );
    expect(docket.log).not.toMatch(/marker/i);
  });

  it('continues after a restart and does not exceed three tries', async () => {
    await open(ntfy.env);
    ntfy.answers = ['silent', 500, 500];
    const id = await ask();
    await expect.poll(() => ntfy.messages.length).toBe(1);
    const start = Date.now();
    await docket.restart();
    expect(Date.now() - start).toBeLessThan(4_000);
    await expect.poll(async () => state(id), { timeout: 10_000 }).toBe('failed');
    expect(ntfy.messages).toHaveLength(3);
  });
});

it('AC-052: sends the message of a question that was answered while another one waited', async () => {
  await open(ntfy.env);
  ntfy.answers = ['silent'];
  const first = await ask();
  await expect.poll(() => ntfy.messages.length).toBe(1);
  const second = await ask();
  await owner.post(`/api/tasks/${second}/answer`, { question: 1, text: 'A' });
  await expect
    .poll(() => ntfy.messages.map((message) => message.body), { timeout: 10_000 })
    .toEqual([first, first, second].map((id) => `${id} needs you`));
});

it('AC-052: shows the failure also when the question was answered before it', async () => {
  await open(ntfy.env);
  ntfy.answers = [500, 500, 500];
  const id = await ask();
  await owner.post(`/api/tasks/${id}/answer`, { question: 1, text: 'A' });
  const activity = async (): Promise<unknown> =>
    ((await owner.get(`/api/tasks/${id}`)).json() as { activity: unknown }).activity;
  expect(await activity()).toMatchObject([{}, { text: 'Asked you' }, {}, {}]);
  await expect
    .poll(activity, { timeout: 10_000 })
    .toMatchObject([
      { text: 'Answered' },
      { text: 'Asked you. The notification failed', details: ['Marker question?'] },
      {},
      {},
    ]);
});

it('AC-052: needs an HTTPS address for the link', async () => {
  await open({});
  const env = { ...ntfy.env, DOCKET_ORIGINS: 'http://localhost:8420' };
  await expect(Docket.start({ password: false, env })).rejects.toThrow('HTTPS');
});

describe('AC-059 in part: without an address', () => {
  it.each(['no setting', 'no file', 'an empty file'])('%s turns off only this', async (kind) => {
    ntfy.write('\n');
    await open(
      kind === 'no setting'
        ? {}
        : kind === 'no file'
          ? { DOCKET_NTFY_FILE: '/nonexistent/address' }
          : ntfy.env,
    );
    const id = await ask();
    await expect.poll(async () => state(id)).toBe('off');
    expect((await owner.post(`/api/tasks/${id}/answer`, { question: 1, text: 'A' })).status).toBe(
      200,
    );
    expect(ntfy.messages).toHaveLength(0);
  });

  it('a wrong address stops the start, without its text', async () => {
    await open({});
    ntfy.write(`ftp://${TOPIC}`);
    const failed = Docket.start({ password: false, env: ntfy.env });
    await expect(failed).rejects.toThrow('DOCKET_NTFY_FILE');
    await expect(failed).rejects.not.toThrow(TOPIC);
  });
});

describe('a test message', () => {
  const send = async (): Promise<number> => (await owner.post('/api/notifications/test')).status;
  const shown = async (): Promise<unknown> => {
    const { notifications, has_problem } = (await owner.get('/api/home')).json() as Home;
    return [notifications, has_problem];
  };

  it('goes once to ntfy, and the state follows the last message', async () => {
    await open(ntfy.env);
    expect(await shown()).toEqual(['on', false]);
    expect(await send()).toBe(200);
    expect(ntfy.messages).toMatchObject([
      { method: 'POST', path: `/${TOPIC}`, body: 'Docket sends notifications' },
    ]);
    expect(ntfy.messages[0]?.headers['click']).toBe(`${SECURE_ORIGIN}/`);
    ntfy.answers = [500];
    const refused = await owner.post('/api/notifications/test');
    expect(refused.status).toBe(409);
    expect(refused.text + docket.log).not.toContain(TOPIC);
    expect(ntfy.messages).toHaveLength(2);
    expect(await shown()).toEqual(['failed', true]);
    await docket.restart();
    expect(await shown()).toEqual(['failed', true]);
    expect(await send()).toBe(200);
    expect(await shown()).toEqual(['on', false]);
  });

  it('is refused without the setting', async () => {
    await open({});
    expect(await send()).toBe(409);
    expect(await shown()).toEqual(['off', false]);
  });

  it('that a question did not send is still known after a restart', async () => {
    await open(ntfy.env);
    ntfy.answers = [500, 500, 500];
    const id = await ask();
    await expect.poll(async () => state(id), { timeout: 10_000 }).toBe('failed');
    expect(await shown()).toEqual(['failed', true]);
    await docket.restart();
    expect(await shown()).toEqual(['failed', true]);
    // The test is the newer result.
    expect(await send()).toBe(200);
    await docket.restart();
    expect(await shown()).toEqual(['on', false]);
  });
});
