// What Docket takes from a linked page (R-051, AC-051): its title only, within the limits of
// time and size, as plain text.
import { brotliCompressSync, deflateSync, gzipSync } from 'node:zlib';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { html, paths, redirect, type Handler } from '../support/pages.ts';
import { World } from '../support/titles.ts';

const PUBLIC = '11.0.0.1';
/** The most bytes of a page that are read. */
const LIMIT = 1_000_000;

let world: World;

afterEach(async () => {
  await world.stop();
});

/** A server with one page on a.test for each path. */
async function serve(handlers: Record<string, Handler>): Promise<void> {
  world = await World.start(async (pages) => {
    await pages.name('a.test', PUBLIC, paths(handlers));
  });
}

/** The titles of these pages of a.test, in the order of the paths. */
async function titles(handlers: Record<string, Handler>): Promise<(string | null)[]> {
  await serve(handlers);
  const number = await world.add(...Object.keys(handlers).map((path) => `http://a.test${path}`));
  return world.titles(number);
}

function send(
  body: string | Buffer,
  headers: Record<string, string> = { 'content-type': 'text/html' },
  status = 200,
): Handler {
  return (_request, response) => {
    response.writeHead(status, headers);
    response.end(body);
  };
}

describe('R-051: the limits of a read', () => {
  it('stops after 5 seconds for a head or a body that does not come', async () => {
    await serve({
      '/head': () => {
        // Never answers.
      },
      // One byte at a time, so no pause is long.
      '/body': (_request, response) => {
        response.writeHead(200, { 'content-type': 'text/html' });
        response.write('<title>Slow</title>');
        const timer = setInterval(() => response.write(' '), 200);
        response.on('close', () => {
          clearInterval(timer);
        });
      },
      '/fast': html('Fast'),
    });
    const before = Date.now();
    const number = await world.add(
      'http://a.test/head',
      'http://a.test/body',
      'http://a.test/fast',
    );
    await world.read(number, 1);
    expect(Date.now() - before).toBeGreaterThan(4_000);
    await world.read(number, 3);
    expect(Date.now() - before).toBeLessThan(13_000);
    expect(await world.titles(number)).toEqual([null, null, 'Fast']);
    await expect.poll(() => world.pages.open).toBe(0);
  });

  it('counts the 5 seconds over all redirects', async () => {
    const later =
      (handler: Handler): Handler =>
      (request, response) => {
        setTimeout(() => {
          handler(request, response);
        }, 1_800);
      };
    await serve({
      '/0': later(redirect('/1')),
      '/1': later(redirect('/2')),
      '/2': later(html('Too late')),
    });
    const number = await world.add('http://a.test/0');
    expect(await world.titles(number)).toEqual([null]);
  });

  it('reads at most 1 MB, and takes a title that is complete within it', async () => {
    const title = '<title>Edge</title>';
    const filled = (length: number): string =>
      `<!--${'x'.repeat(length - title.length - 7)}-->${title}`;
    const endless =
      (start: string): Handler =>
      (_request, response) => {
        response.writeHead(200, { 'content-type': 'text/html' });
        response.write(start);
        const chunk = 'x'.repeat(65_536);
        const more = (): void => {
          while (!response.destroyed && response.write(chunk)) {
            // Writes until the reader is slower.
          }
        };
        response.on('drain', more);
        more();
      };
    const before = Date.now();
    expect(
      await titles({
        '/fits': send(filled(LIMIT)),
        '/over': send(filled(LIMIT + 1)),
        '/first': send(`${title}${'x'.repeat(2 * LIMIT)}`),
        '/last': send(`${'x'.repeat(2 * LIMIT)}${title}`),
        '/endless': endless(title),
        '/nothing': endless('<html>'),
      }),
    ).toEqual(['Edge', null, 'Edge', null, 'Edge', null]);
    expect(Date.now() - before).toBeLessThan(5_000);
    await expect.poll(() => world.pages.open).toBe(0);
  });

  it('gives up on a compressed answer, and takes an answer that says identity', async () => {
    const page = '<title>Packed</title>';
    const packed = (coding: string, body: Buffer): Handler =>
      send(body, { 'content-type': 'text/html', 'content-encoding': coding });
    expect(
      await titles({
        '/gzip': packed('gzip', gzipSync(page)),
        '/br': packed('br', brotliCompressSync(page)),
        '/deflate': packed('deflate', deflateSync(page)),
        // Also when the bytes are plain after all.
        '/claimed': packed('gzip', Buffer.from(page)),
        '/both': packed('gzip, identity', Buffer.from(page)),
        '/identity': packed('identity', Buffer.from(page)),
      }),
    ).toEqual([null, null, null, null, null, 'Packed']);
  });

  it('takes a title only from a page with status 200 and an HTML type', async () => {
    const page = '<title>Kind</title>';
    const typed = (type: string): Handler => send(page, { 'content-type': type });
    const status = (code: number): Handler => send(page, { 'content-type': 'text/html' }, code);
    expect(
      await titles({
        '/plain': typed('text/plain'),
        '/json': typed('application/json'),
        '/image': typed('image/png'),
        '/xml': typed('text/xml'),
        '/htmlish': typed('text/html-sandboxed'),
        '/none': send(page, {}),
        '/201': status(201),
        '/203': status(203),
        '/206': status(206),
        '/404': status(404),
        '/500': status(500),
        '/upper': typed('TEXT/HTML ; Charset=UTF-8'),
        '/xhtml': typed('application/xhtml+xml'),
      }),
    ).toEqual([...Array.from({ length: 11 }, () => null), 'Kind', 'Kind']);
  });

  it('survives broken answers', async () => {
    let broken: Server | undefined;
    try {
      // What is no HTTP, more headers than the limit of Node, and a body that ends too early.
      const answers = [
        'no HTTP at all\r\n\r\n',
        `HTTP/1.1 200 OK\r\ncontent-type: text/html\r\nx-big: ${'a'.repeat(20_000)}\r\n\r\n<title>Big</title>`,
        'HTTP/1.1 200 OK\r\ncontent-type: text/html\r\ncontent-length: 500\r\n\r\n<title>Cut</title>',
        'HTTP/1.1 101 Switching Protocols\r\nupgrade: websocket\r\nconnection: upgrade\r\n\r\n',
        '',
      ];
      await serve({ '/fine': html('Fine') });
      broken = createServer();
      broken.on('connection', (socket) => {
        socket.once('data', (data) => {
          const index = Number(/^GET \/(\d)/.exec(data.toString())?.[1]);
          socket.end(answers[index] ?? '');
        });
      });
      await new Promise<void>((resolve) => broken?.listen(0, '127.0.0.1', resolve));
      world.pages.names['broken.test'] = ['11.0.0.9'];
      world.docket.setNet({
        names: world.pages.names,
        ports: {
          ...world.pages.net.ports,
          '11.0.0.9 80': (broken.address() as AddressInfo).port,
        },
      });
      const number = await world.add(
        ...answers.map((_, index) => `http://broken.test/${index}`),
        'http://a.test/fine',
      );
      expect(await world.titles(number)).toEqual([...answers.map(() => null), 'Fine']);
    } finally {
      broken?.close();
    }
  });
});

describe('R-051: the text of a title', () => {
  it('reads the charset of the header, then of the meta tag, then UTF-8', async () => {
    // "Přístav" and "š" in windows-1250 and in ISO 8859-2.
    const czech = [0x50, 0xf8, 0xed, 0x73, 0x74, 0x61, 0x76, 0x20];
    const page = (start: string, last: number): Buffer =>
      Buffer.concat([
        Buffer.from(`${start}<title>`),
        Buffer.from([...czech, last]),
        Buffer.from('</title>'),
      ]);
    const win = 'text/html; charset=windows-1250';
    expect(
      await titles({
        '/header': send(page('', 0x9a), { 'content-type': win }),
        '/quoted': send(page('', 0x9a), { 'content-type': 'text/html; charset="Windows-1250"' }),
        '/meta': send(page('<meta charset="iso-8859-2">', 0xb9)),
        '/equiv': send(
          page('<meta http-equiv="Content-Type" content="text/html; charset=windows-1250">', 0x9a),
        ),
        '/first': send(page('<meta charset="iso-8859-2">', 0x9a), { 'content-type': win }),
        '/utf8': send('<title>Přístav š</title>'),
        '/bom': send('\uFEFF<title>Přístav š</title>'),
        // A declaration that comes too late does not count.
        '/late': send(`<!--${'x'.repeat(1_100)}--><meta charset="iso-8859-2"><title>Ř</title>`),
        '/unknown': send('<title>No</title>', { 'content-type': 'text/html; charset=klingon' }),
        '/unknown-meta': send('<meta charset="klingon"><title>No</title>'),
      }),
    ).toEqual([...Array.from({ length: 7 }, () => 'Přístav š'), 'Ř', null, null]);
  });

  it('takes the first title element, as text', async () => {
    const pages: [string, string | null][] = [
      ['<title>  Tide\n\t tables \r\n </title>', 'Tide tables'],
      [
        '<title>&amp; &lt;b&gt; &#x41;&#66; &quot;&apos;&hellip; &unknown; &constructor; &#1114112;</title>',
        '& <b> AB "\'… &unknown; &constructor; \uFFFD',
      ],
      ['<title>a\u202Eb\u0007c\u2066d\u200F &#x202E;&#8238;&#7;e</title>', 'abcd e'],
      [`<title>${'x'.repeat(500)}</title>`, 'x'.repeat(200)],
      [`<title>${'x'.repeat(199)}😀 more</title>`, 'x'.repeat(199)],
      [`<title>${' '.repeat(5_000)}Far</title>`, 'Far'],
      ['<title>   </title>', null],
      ['<title>\u202E\u200B\uFEFF&#8206;</title>', null],
      ['<!-- <title>no</title> --><title>yes</title>', 'yes'],
      ['<script>var s = "<title>no</title>";</script><title>yes</title>', 'yes'],
      ['<style>/* <title>no</title> */</style><TITLE lang="en">Upper</TITLE >', 'Upper'],
      ['<meta content="a > <title>no</title>"><title>yes</title>', 'yes'],
      ['<titles>no</titles><title>yes</title><title>no</title>', 'yes'],
      ['<title><b>bold</b> <!-- kept --></title>', '<b>bold</b> <!-- kept -->'],
      ['<title>no end', null],
      ['<!-- <title>no</title>', null],
      ['<script><title>no</title>', null],
      ['<p>No title</p>', null],
    ];
    const handlers = Object.fromEntries(
      pages.map(([page], index) => [`/${index}`, send(page)] as const),
    );
    expect(await titles(handlers)).toEqual(pages.map(([, title]) => title));
  });
});

describe('R-051: what a page receives', () => {
  it('gets a GET without anything that identifies the owner', async () => {
    const proxied: string[] = [];
    const proxy = createServer((request, response) => {
      proxied.push(request.url ?? '');
      response.end();
    });
    await new Promise<void>((resolve) => proxy.listen(0, '127.0.0.1', resolve));
    const address = `http://127.0.0.1:${(proxy.address() as AddressInfo).port}`;
    try {
      world = await World.start(
        async (pages) => {
          await pages.name(
            'a.test',
            PUBLIC,
            paths({
              '/start': (_request, response) => {
                response.writeHead(302, { location: '/end', 'set-cookie': 'seen=1' });
                response.end();
              },
              '/end': html('End'),
            }),
          );
        },
        { env: { HTTP_PROXY: address, HTTPS_PROXY: address, NODE_USE_ENV_PROXY: '1' } },
      );
      const number = await world.add('http://a.test/start#secret-part');
      expect(await world.titles(number)).toEqual(['End']);
      expect(world.pages.requests.map(({ method, path }) => `${method} ${path}`)).toEqual([
        'GET /start',
        'GET /end',
      ]);
      for (const { headers } of world.pages.requests) {
        expect(headers).toMatchObject({
          host: 'a.test',
          accept: 'text/html',
          'accept-encoding': 'identity',
          'user-agent': 'Docket',
        });
        const others = Object.keys(headers).filter(
          (name) =>
            !['host', 'accept', 'accept-encoding', 'user-agent', 'connection'].includes(name),
        );
        expect(others).toEqual([]);
      }
      // One connection for each request: none is kept and used again.
      expect(world.pages.connections).toHaveLength(2);
      expect(proxied).toEqual([]);
    } finally {
      proxy.close();
    }
  });
});
