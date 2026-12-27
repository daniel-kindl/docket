// Slice 15: what a phone needs to install Docket and to share to it (R-046), over HTTP.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Docket, SECURE_ORIGIN, type Owner } from '../support/docket.ts';
import { sizeOf } from '../support/pictures.ts';

interface Manifest {
  id: string;
  name: string;
  start_url: string;
  scope: string;
  display: string;
  icons: { src: string; sizes: string; type: string; purpose: string }[];
  share_target: unknown;
}

describe('an installed Docket', () => {
  let docket: Docket;
  let owner: Owner;
  beforeAll(async () => {
    docket = await Docket.start();
    owner = await docket.login();
  });
  afterAll(async () => docket.stop());

  const manifest = async (): Promise<Manifest> =>
    (await docket.call('/manifest.webmanifest')).json() as Manifest;

  // The browser asks for the manifest without a cookie.
  it('describes itself without a login, on both addresses', async () => {
    for (const host of [new URL(docket.origin).host, new URL(SECURE_ORIGIN).host]) {
      const answer = await docket.call('/manifest.webmanifest', { host });
      expect(answer.status).toBe(200);
      expect(answer.headers['content-type']).toBe('application/manifest+json');
      expect(answer.headers['cache-control']).toBe('no-cache');
      expect(answer.headers['content-security-policy']).toContain("manifest-src 'self'");
    }
    expect(await manifest()).toMatchObject({
      id: '/',
      name: 'Docket',
      start_url: '/',
      scope: '/',
      display: 'standalone',
    });
  });

  it('takes text, links, images and files from the share menu', async () => {
    expect((await manifest()).share_target).toEqual({
      action: '/share',
      method: 'POST',
      enctype: 'multipart/form-data',
      params: {
        title: 'title',
        text: 'text',
        url: 'url',
        files: [{ name: 'files', accept: ['image/*', 'application/pdf', '*/*'] }],
      },
    });
  });

  it('has icons of the sizes that it states', async () => {
    const { icons } = await manifest();
    expect(icons.map(({ sizes, purpose }) => `${sizes} ${purpose}`)).toEqual([
      '192x192 any',
      '512x512 any',
      '512x512 maskable',
    ]);
    for (const { src, sizes, type } of icons) {
      const icon = await docket.bytes('GET', docket.origin + src);
      expect(icon.status).toBe(200);
      expect(icon.headers['content-type']).toBe(type);
      const { width, height } = await sizeOf(icon.bytes);
      expect(`${width}x${height}`).toBe(sizes);
    }
  });

  it('serves the worker for all pages, and the browser checks it for a new version', async () => {
    const worker = await docket.call('/worker.js');
    expect(worker.status).toBe(200);
    expect(worker.headers['content-type']).toBe('text/javascript; charset=utf-8');
    expect(worker.headers['cache-control']).toBe('no-cache');
  });

  // The worker of the browser takes a share. One that passes it is a change from an unknown site.
  it('keeps nothing of a share that reaches the server', async () => {
    for (const origin of [undefined, 'null', 'https://evil.example', docket.origin]) {
      const answer = await docket.call('/share', {
        method: 'POST',
        body: { text: 'From a share' },
        headers: { cookie: owner.cookie, ...(origin === undefined ? {} : { origin }) },
      });
      expect(answer.status).toBe(origin === docket.origin ? 404 : 403);
    }
    expect((await owner.get('/api/ideas')).json()).toMatchObject({ total: 0 });
    expect(docket.log).not.toContain('From a share');
  });
});
