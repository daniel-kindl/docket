// The connections that read the titles of linked pages (R-051, AC-051). A private address, in any
// notation and by any way, gets no connection. All names and addresses are pretended.
import { afterEach, describe, expect, it } from 'vitest';
import { certificate, html, paths, redirect, type Certificate } from '../support/pages.ts';
import { World } from '../support/titles.ts';

/** Public by the rules of Docket. No connection to them leaves the test. */
const PUBLIC = '11.0.0.1';
const OTHER = '11.0.0.2';
const PUBLIC_V6 = '2a00:1::1';

let world: World;

afterEach(async () => {
  await world.stop();
});

describe('AC-051: an address that is not public gets no connection', () => {
  const literals: Record<string, string[]> = {
    'special ranges of IPv4': [
      '127.0.0.1',
      '127.255.255.254',
      '0.0.0.0',
      '10.0.0.1',
      '100.64.0.1',
      '100.127.255.255',
      '169.254.169.254',
      '172.16.0.1',
      '172.31.255.255',
      '192.0.0.8',
      '192.0.2.1',
      '192.88.99.1',
      '192.168.0.1',
      '198.18.0.1',
      '198.19.255.255',
      '198.51.100.1',
      '203.0.113.1',
      '224.0.0.1',
      '239.255.255.250',
      '240.0.0.1',
      '255.255.255.255',
    ],
    'other notations of IPv4': [
      '2130706433',
      '0x7f000001',
      '017700000001',
      '127.1',
      '0177.0.0.1',
      '127.0.0.1.',
      '%31%32%37.0.0.1',
      '①②⑦.0.0.1',
      '0x0a.0.0.1',
      '100.64.1',
      '3232235521',
      '0',
    ],
    IPv6: [
      '[::1]',
      '[::]',
      '[0:0:0:0:0:0:0:1]',
      '[::ffff:127.0.0.1]',
      '[::ffff:11.0.0.1]',
      '[::127.0.0.1]',
      '[::11.0.0.1]',
      '[64:ff9b::7f00:1]',
      '[64:ff9b::11.0.0.1]',
      '[64:ff9b:1::1]',
      '[fe80::1]',
      '[fc00::1]',
      '[fd7a:115c:a1e0::1]',
      '[ff02::1]',
      '[100::1]',
    ],
    'special ranges inside 2000::/3 and outside of it': [
      '[2001::1]',
      '[2001:2::1]',
      '[2001:1ff::1]',
      '[2001:db8::1]',
      '[2002:7f00:1::1]',
      '[2002:b00:1::1]',
      '[3fff::1]',
      '[4000::1]',
      '[5f00::1]',
      '[1fff::1]',
    ],
  };

  for (const [name, hosts] of Object.entries(literals)) {
    it(`written in a link: ${name}`, async () => {
      world = await World.start();
      const addresses = hosts.flatMap((host) => [`http://${host}/`]);
      for (let start = 0; start < addresses.length; start += 20) {
        const group = addresses.slice(start, start + 20);
        const number = await world.add(...group);
        expect(await world.titles(number)).toEqual(group.map(() => null));
      }
      expect(world.pages.connections).toEqual([]);
    });
  }

  it('written in an HTTPS link', async () => {
    world = await World.start();
    const number = await world.add('https://127.0.0.1/', 'https://[::1]/', 'https://10.0.0.1/');
    expect(await world.titles(number)).toEqual([null, null, null]);
    expect(world.pages.connections).toEqual([]);
  });

  it('with a zone, which is no link or a link that is not read', async () => {
    world = await World.start();
    const answer = await world.owner.post('/api/ideas', { content: 'http://[fe80::1%25eth0]/' });
    if (answer.status === 201) {
      const { number } = answer.json() as { number: number };
      const { links } = await world.idea(number);
      expect(await world.titles(number)).toEqual(links.map(() => null));
    }
    expect(world.pages.connections).toEqual([]);
  });

  it('behind a name, also as localhost and with a trailing dot', async () => {
    const answers: Record<string, string[]> = {
      localhost: ['127.0.0.1', '::1'],
      'localhost.': ['127.0.0.1'],
      'loop.test': ['127.0.0.1'],
      'loop6.test': ['::1'],
      'home.test': ['192.168.0.10'],
      'link.test': ['169.254.169.254'],
      'link6.test': ['fe80::1'],
      'zone.test': ['fe80::1%eth0'],
      'tail.test': ['100.101.102.103'],
      'tail6.test': ['fd7a:115c:a1e0::5'],
      'mapped.test': ['::ffff:10.0.0.1'],
      'nat64.test': ['64:ff9b::a00:1'],
      // One private address refuses the name, in each order.
      'mixed.test': [PUBLIC, '10.0.0.1'],
      'mixed2.test': ['10.0.0.1', PUBLIC],
      'mixed6.test': [PUBLIC_V6, '::1'],
      'mixed46.test': [PUBLIC, 'fd00::1'],
      'empty.test': [],
      'junk.test': ['not an address'],
    };
    world = await World.start(async (pages) => {
      Object.assign(pages.names, answers);
      await pages.site(`${PUBLIC} 80`, html('public'));
      await pages.site(`${PUBLIC_V6} 80`, html('public'));
    });
    const addresses = [...Object.keys(answers), 'unknown.test'].map((name) => `http://${name}/`);
    const number = await world.add(...addresses);
    expect(await world.titles(number)).toEqual(addresses.map(() => null));
    expect(world.pages.connections).toEqual([]);
  });

  it('on a port that is not the standard one, or with a user or a password', async () => {
    world = await World.start(async (pages) => {
      pages.names['a.test'] = [PUBLIC];
      await pages.site(`${PUBLIC} 80`, html('public'));
    });
    const number = await world.add(
      'http://a.test:8080/',
      'http://a.test:443/',
      'https://a.test:80/',
      'http://a.test:0/',
      'http://a.test:22/',
      'http://user:pw@a.test/',
      'http://user@a.test/',
      'https://:pw@a.test/',
    );
    expect(await world.titles(number)).toEqual(Array.from({ length: 8 }, () => null));
    expect(world.pages.connections).toEqual([]);
  });
});

describe('R-051: each connection goes to the address that was checked', () => {
  it('reaches public addresses of IPv4 and IPv6, by name and written', async () => {
    world = await World.start(async (pages) => {
      pages.names['a.test'] = [PUBLIC];
      pages.names['six.test'] = [PUBLIC_V6];
      await pages.site(`${PUBLIC} 80`, html('four'));
      await pages.site(`${PUBLIC_V6} 80`, html('six'));
    });
    const number = await world.add(
      'http://a.test/',
      'http://six.test/',
      `http://${PUBLIC}/`,
      `http://[${PUBLIC_V6}]/`,
      'http://A.TEST:80/x',
    );
    expect(await world.titles(number)).toEqual(['four', 'six', 'four', 'six', 'four']);
    expect(world.pages.requests.map(({ site, headers }) => [site, headers.host])).toEqual([
      [`${PUBLIC} 80`, 'a.test'],
      [`${PUBLIC_V6} 80`, 'six.test'],
      [`${PUBLIC} 80`, PUBLIC],
      [`${PUBLIC_V6} 80`, `[${PUBLIC_V6}]`],
      [`${PUBLIC} 80`, 'a.test'],
    ]);
  });

  it('connects once to one of two public addresses', async () => {
    world = await World.start(async (pages) => {
      pages.names['two.test'] = [PUBLIC, OTHER];
      await pages.site(`${PUBLIC} 80`, html('one'));
      await pages.site(`${OTHER} 80`, html('two'));
    });
    const number = await world.add('http://two.test/');
    expect((await world.titles(number))[0]).toMatch(/^(?:one|two)$/);
    expect(world.pages.connections).toHaveLength(1);
  });

  it('does not look a name up again between the check and the connection', async () => {
    world = await World.start(async (pages) => {
      pages.names['turn.test'] = [[PUBLIC], ['127.0.0.1']];
      pages.names['turned.test'] = [['127.0.0.1'], [PUBLIC]];
      await pages.site(`${PUBLIC} 80`, html('public'));
    });
    const turn = await world.add('http://turn.test/');
    expect(await world.titles(turn)).toEqual(['public']);
    const turned = await world.add('http://turned.test/');
    expect(await world.titles(turned)).toEqual([null]);
    expect(world.pages.connections).toEqual([`${PUBLIC} 80`]);
  });

  it('checks the address again after a redirect to the same name', async () => {
    world = await World.start(async (pages) => {
      pages.names['flip.test'] = [[PUBLIC], ['127.0.0.1']];
      await pages.site(`${PUBLIC} 80`, paths({ '/': redirect('/next'), '/next': html('no') }));
    });
    const number = await world.add('http://flip.test/');
    expect(await world.titles(number)).toEqual([null]);
    expect(world.pages.connections).toEqual([`${PUBLIC} 80`]);
  });
});

describe('R-051: redirects', () => {
  /** A chain of redirects with this many steps before the page. */
  function chain(steps: number): ReturnType<typeof paths> {
    const statuses = [301, 302, 303, 307, 308];
    const handlers = Object.fromEntries(
      Array.from({ length: steps }, (_, step) => [
        `/${step}`,
        redirect(`/${step + 1}`, statuses[step % statuses.length] ?? 302),
      ]),
    );
    return paths({ ...handlers, [`/${steps}`]: html('arrived') });
  }

  it('follows 3, and the 4th ends the read', async () => {
    world = await World.start(async (pages) => {
      await pages.name('one.test', PUBLIC, chain(1));
      await pages.name('three.test', OTHER, chain(3));
      await pages.name('four.test', '11.0.0.3', chain(4));
    });
    const number = await world.add(
      'http://one.test/0',
      'http://three.test/0',
      'http://four.test/0',
    );
    expect(await world.titles(number)).toEqual(['arrived', 'arrived', null]);
    expect(world.pages.requests.filter(({ site }) => site === '11.0.0.3 80')).toHaveLength(4);
  });

  it('follows relative ones and ones to other names', async () => {
    world = await World.start(async (pages) => {
      await pages.name(
        'a.test',
        PUBLIC,
        paths({
          '/dir/start': redirect('next?q=1'),
          '/dir/next?q=1': redirect('//b.test/end'),
        }),
      );
      await pages.name('b.test', OTHER, paths({ '/end': html('end') }));
    });
    const number = await world.add('http://a.test/dir/start');
    expect(await world.titles(number)).toEqual(['end']);
  });

  it('does not follow one to another scheme, port, user or private address', async () => {
    const targets = [
      'ftp://a.test/',
      'file:///etc/hostname',
      'data:text/html,<title>x</title>',
      'http://a.test:8080/',
      'https://a.test:8443/',
      'http://user:pw@a.test/',
      'http://127.0.0.1/',
      'http://[::1]/',
      'http://2130706433/',
      'http://[::ffff:11.0.0.1]/',
      'http://private.test/',
      'http://',
    ];
    world = await World.start(async (pages) => {
      pages.names['private.test'] = ['10.1.2.3'];
      await pages.name(
        'a.test',
        PUBLIC,
        paths({
          ...Object.fromEntries(targets.map((target, index) => [`/${index}`, redirect(target)])),
          '/none': (_request, response) => {
            response.writeHead(302, { 'content-type': 'text/html' });
            response.end('<title>no</title>');
          },
          '/choices': redirect('/page', 300),
          '/page': html('not followed'),
        }),
      );
    });
    const addresses = [...targets.map((_, index) => `${index}`), 'none', 'choices'].map(
      (path) => `http://a.test/${path}`,
    );
    const number = await world.add(...addresses);
    expect(await world.titles(number)).toEqual(addresses.map(() => null));
    // Only the first request of each link arrived, and nothing went elsewhere.
    expect(world.pages.requests).toHaveLength(addresses.length);
    expect(new Set(world.pages.connections)).toEqual(new Set([`${PUBLIC} 80`]));
  });
});

describe('R-051: HTTPS', () => {
  async function secure(): Promise<void> {
    let trusted: Certificate | undefined;
    world = await World.start(
      async (pages) => {
        pages.names['secure.test'] = [PUBLIC];
        pages.names['wrong.test'] = [OTHER];
        pages.names['untrusted.test'] = ['11.0.0.3'];
        pages.names['plain.test'] = ['11.0.0.4'];
        trusted = certificate(
          pages.folder,
          'trusted',
          `DNS:secure.test,IP:11.0.0.5,IP:${PUBLIC_V6}`,
        );
        const untrusted = certificate(pages.folder, 'untrusted', 'DNS:untrusted.test');
        await pages.site(`${PUBLIC} 443`, html('secure'), trusted);
        await pages.site(`${OTHER} 443`, html('wrong name'), trusted);
        await pages.site('11.0.0.3 443', html('untrusted'), untrusted);
        await pages.site('11.0.0.5 443', html('by address'), trusted);
        await pages.site(`${PUBLIC_V6} 443`, html('by address 6'), trusted);
        await pages.site('11.0.0.6 443', html('wrong address'), trusted);
        await pages.site('11.0.0.4 80', redirect('https://secure.test/'));
      },
      (pages) => ({
        env: { NODE_EXTRA_CA_CERTS: trusted?.file ?? '' },
        containerArgs: [`--volume=${pages.folder}:${pages.folder}`],
      }),
    );
  }

  it('checks the certificate for the name or the written address', async () => {
    await secure();
    const number = await world.add(
      'https://secure.test/',
      'https://wrong.test/',
      'https://untrusted.test/',
      'https://11.0.0.5/',
      `https://[${PUBLIC_V6}]/`,
      'https://11.0.0.6/',
      'http://plain.test/',
    );
    expect(await world.titles(number)).toEqual([
      'secure',
      null,
      null,
      'by address',
      'by address 6',
      null,
      'secure',
    ]);
    const asked = world.pages.requests.map(({ site, name }) => [site, name]);
    expect(asked).toContainEqual([`${PUBLIC} 443`, 'secure.test']);
    // No request went over a connection whose certificate is not right.
    expect(asked.map(([site]) => site)).not.toContain(`${OTHER} 443`);
    expect(asked.map(([site]) => site)).not.toContain('11.0.0.3 443');
    expect(asked.map(([site]) => site)).not.toContain('11.0.0.6 443');
  });

  it('checks it also when the environment turns the check off', async () => {
    let untrusted: Certificate | undefined;
    world = await World.start(
      async (pages) => {
        pages.names['untrusted.test'] = [PUBLIC];
        untrusted = certificate(pages.folder, 'untrusted', 'DNS:untrusted.test');
        await pages.site(`${PUBLIC} 443`, html('untrusted'), untrusted);
      },
      { env: { NODE_TLS_REJECT_UNAUTHORIZED: '0' } },
    );
    const number = await world.add('https://untrusted.test/');
    expect(await world.titles(number)).toEqual([null]);
    expect(world.pages.requests).toEqual([]);
  });
});
