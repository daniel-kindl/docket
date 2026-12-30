// The program docket-helper with real containers (SPEC.md, R-075, R-076).
import { execFileSync } from 'node:child_process';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { beforeAll, expect, it } from 'vitest';
import type { Failure } from '../../src/shared/update.ts';
import {
  buildImages,
  docker,
  listFolder,
  NEW,
  OLD,
  poll,
  Site,
  type SiteOptions,
} from './server.ts';

beforeAll(buildImages);

async function on(options: SiteOptions, test: (site: Site) => Promise<void>): Promise<void> {
  const site = await Site.start(options);
  try {
    site.startHelper();
    await test(site);
  } catch (error) {
    throw new Error(`The helper said:\n${site.log}`, { cause: error });
  } finally {
    await site.stop();
  }
}

const wait = async (time: number): Promise<void> =>
  new Promise((resolve) => {
    setTimeout(resolve, time);
  });

/** The update failed, and the old version runs with all that the owner had. */
async function failed(site: Site, reason: Failure, before: unknown): Promise<void> {
  await poll(async () => (await site.view())?.failed?.reason, { timeout: 200_000 }).toBe(reason);
  const home = await site.home();
  expect(home.version.running).toBe(OLD);
  expect(home.update.failed?.version).toBe(NEW);
  // The page shows nothing of the server.
  expect(JSON.stringify(home)).not.toContain(site.folder);
  expect(JSON.stringify(home)).not.toContain(site.image);
  expect(site.usedVersion).toBe(OLD);
  expect(site.content()).toEqual(before);
}

it.concurrent.each([true, false])(
  'AC-075: installs a version, with the login %s',
  async (login) => {
    await on({ login }, async (site) => {
      const before = site.content();
      const text = readFileSync(site.composeFile, 'utf8');
      await site.update();
      let lastOld = 0;
      let firstNew = 0;
      let isDone = false;
      while (!isDone) {
        const home = await site.home().catch(() => undefined);
        if (home?.version.running === OLD) {
          lastOld = Date.now();
        } else if (home?.version.running === NEW) {
          firstNew ||= Date.now();
          isDone = home.update.running === null;
        }
        await wait(100);
      }
      expect(firstNew - lastOld).toBeGreaterThan(0);
      expect(firstNew - lastOld).toBeLessThan(120_000);
      // Only the version changed in the file of the owner.
      expect(readFileSync(site.composeFile, 'utf8')).toBe(text.replace(`:${OLD}`, `:${NEW}`));
      expect(site.content()).toEqual(before);
      expect(await site.view()).toEqual({ can: true, running: null, failed: null });
      expect(existsSync(join(site.state, 'data-before/docket.db'))).toBe(true);
    });
  },
);

/** Copies the data before each start of a version: the first try, and the way back. */
const SNAPSHOT = (site: Site): string => `
case "$when $* " in
  "before compose"*" up "*)
    cp -a ${site.data} ${site.folder}/snapshots/$(ls ${site.folder}/snapshots | wc -l);;
  "before compose"*" stop "*) echo stop >> ${site.folder}/stops;;
esac`;

it.concurrent.each(['ends', 'migration', 'silent', 'hostile'] as const)(
  'AC-076: takes back a version that is bad: %s',
  async (variant) => {
    await on({ variant }, async (site) => {
      const before = site.content();
      const outside = listFolder(site.outside);
      site.setHook(SNAPSHOT(site));
      // The sign of an earlier start does not count.
      const sign = JSON.stringify({ version: NEW, start: 'before' });
      writeFileSync(join(site.folder, 'request/ready.json'), sign);
      await site.update();
      await failed(site, 'not_started', before);
      expect(site.isHarmed).toBe(variant === 'hostile');
      const [first = '', last = '', ...more] = readdirSync(join(site.folder, 'snapshots'))
        .toSorted()
        .map((name) => join(site.folder, 'snapshots', name));
      expect(more).toEqual([]);
      // The old version once, and the new one once.
      expect(readFileSync(join(site.folder, 'stops'), 'utf8')).toBe('stop\nstop\n');
      expect(listFolder(last)).toEqual(listFolder(first));
      expect(listFolder(site.outside)).toEqual(outside);
      expect(readFileSync(join(site.outside, 'secret'), 'utf8')).toBe('marker-outside');
    });
  },
);

it.concurrent('AC-076: a version that fails after its sign keeps its data', async () => {
  await on({ variant: 'late' }, async (site) => {
    await site.update();
    await poll(() => site.status.update?.state).toBe('done');
    await poll(async () =>
      site.home().then(
        ({ version }) => version.running,
        () => '',
      ),
    ).toBe(NEW);
    await site.addTask('After the update');
    await wait(10_000);
    await site.killHelper();
    site.startHelper();
    await wait(5_000);
    expect(site.usedVersion).toBe(NEW);
    expect(site.status.update?.state).toBe('done');
    expect(JSON.stringify(site.content())).toContain('After the update');
  });
});

/** Kills the helper at a call of docker, for example at the second `up`. */
function killAt(site: Site, when: string, call: string, count: number): void {
  const calls = join(site.folder, 'calls');
  site.setHook(`
case "$when $* " in "${when} "*" ${call} "*|"${when} ${call} "*)
  echo x >> ${calls}
  if [ "$(wc -l < ${calls})" = ${count} ]; then kill -9 $helper; fi;;
esac`);
}

/** Starts the helper again after its end, and waits until Docket runs in one of both versions. */
async function goesOn(site: Site, before: unknown): Promise<void> {
  await poll(() => site.hasHelper, { timeout: 100_000 }).toBe(false);
  site.removeHook();
  site.startHelper();
  await poll(async () => (await site.view())?.running, { timeout: 200_000 }).toBe(null);
  const home = await site.home();
  const { state, reason } = site.status.update ?? {};
  if (home.version.running === NEW) {
    expect([state, reason, site.usedVersion]).toEqual(['done', null, NEW]);
  } else {
    expect([home.version.running, state, site.usedVersion]).toEqual([OLD, 'failed', OLD]);
    expect(['interrupted', 'not_started']).toContain(reason);
  }
  expect(site.content()).toEqual(before);
}

const CALLS = ['image inspect', 'info', 'pull', 'stop', 'up', 'ps'];

it.concurrent.each(
  CALLS.flatMap((call) => ['before', 'after'].map((when) => [when, call] as const)),
)('AC-076: goes on after a kill %s docker %s', async (when, call) => {
  await on({}, async (site) => {
    const before = site.content();
    // The first look at the container is before the update.
    killAt(site, when, call, call === 'ps' ? 2 : 1);
    await site.update();
    await goesOn(site, before);
  });
});

it.concurrent.each(
  ['stop', 'up'].flatMap((call) => ['before', 'after'].map((when) => [when, call] as const)),
)('AC-076: goes on after a kill %s docker %s on the way back', async (when, call) => {
  await on({ variant: 'hostile' }, async (site) => {
    const before = site.content();
    killAt(site, when, call, 2);
    await site.update();
    await goesOn(site, before);
    expect(site.isHarmed).toBe(true);
    expect(site.usedVersion).toBe(OLD);
  });
});

it.concurrent('AC-076: takes back a version that gets no sign of life', async () => {
  await on({}, async (site) => {
    const before = site.content();
    const status = join(site.folder, 'status');
    const once = join(site.folder, 'once');
    // From the stop of the old version to the way back, the helper cannot write its sign.
    site.setHook(`
case "$when $* " in
  "after compose"*" stop "*) [ -e ${once} ] || { touch ${once}; chmod 500 ${status}; };;
  "before compose"*" stop "*) chmod 700 ${status};;
esac`);
    try {
      await site.update();
      await failed(site, 'not_started', before);
    } finally {
      chmodSync(status, 0o700);
    }
    expect(existsSync(once)).toBe(true);
  });
});

it.concurrent('AC-076: keeps what came after the old version runs again', async () => {
  await on({ variant: 'ends' }, async (site) => {
    killAt(site, 'after', 'up', 2);
    await site.update();
    await poll(() => site.hasHelper, { timeout: 100_000 }).toBe(false);
    await site.runs(OLD);
    await site.addTask('After the way back');
    site.removeHook();
    site.startHelper();
    await poll(async () => (await site.view())?.failed?.reason, { timeout: 200_000 }).toBe(
      'not_started',
    );
    expect(JSON.stringify(site.content())).toContain('After the way back');
  });
});

it.concurrent(
  'AC-076: a version that gave its sign stays when the state cannot be saved',
  async () => {
    await on({}, async (site) => {
      site.setHook(`case "$when $* " in "after "*" up "*) chmod 500 ${site.state};; esac`);
      await site.update();
      await poll(() => site.log, { timeout: 100_000 }).toContain('EACCES');
      await site.runs(NEW);
      await site.addTask('After the sign');
      await wait(3_000);
      site.removeHook();
      chmodSync(site.state, 0o700);
      await poll(() => site.status.update?.state).toBe('done');
      expect(site.usedVersion).toBe(NEW);
      expect(JSON.stringify(site.content())).toContain('After the sign');
      // The helper knows at once which version runs now.
      const number = site.writeRequest();
      await poll(() => site.status.update).toMatchObject({ number, reason: 'refused' });
    });
  },
);

it.concurrent(
  'AC-076: a version that gave its sign in its last moment keeps its data',
  async () => {
    await on({ variant: 'silent' }, async (site) => {
      const status = join(site.folder, 'status/status.json');
      const once = join(site.folder, 'once');
      const ready = join(site.folder, 'request/ready.json');
      // Between the look for the sign and the one at the container.
      site.setHook(`
case "$when $* " in "before "*" ps "*)
  start=$(sed -n 's/.*"start":"\\([^"]*\\)".*/\\1/p' ${status})
  if [ -n "$start" ] && [ ! -e ${once} ]; then
    touch ${once} ${join(site.data, 'late')}
    printf '{"version":"${NEW}","start":"%s"}' "$start" > ${ready}
    /usr/local/bin/docker ${site.compose.join(' ')} kill docket
  fi;;
esac`);
      await site.update();
      await poll(() => site.status.update?.state, { timeout: 100_000 }).toBe('done');
      expect(existsSync(once)).toBe(true);
      expect(existsSync(join(site.data, 'late'))).toBe(true);
      expect(site.usedVersion).toBe(NEW);
      expect(docker(...site.compose, 'ps', '--status', 'running', '--quiet').trim()).not.toBe('');
    });
  },
);

it.concurrent('AC-075: refuses when another version runs than the file names', async () => {
  await on({}, async (site) => {
    const { startedAt } = site;
    await poll(async () => (await site.view())?.can).toBe(true);
    await site.killHelper();
    site.writeCompose((text) => text.replace(`:${OLD}`, ':0.9.0'));
    site.startHelper();
    await site.update();
    await poll(async () => (await site.view())?.failed?.reason).toBe('refused');
    expect(site.usedVersion).toBe('0.9.0');
    expect(site.startedAt).toBe(startedAt);
  });
});

/** The helper copies this for some time. */
function addLargeFile(site: Site): void {
  writeFileSync(join(site.data, 'large'), Buffer.alloc(400_000_000, 'x'));
}

it.concurrent.each(['copy', 'back'])(
  'AC-076: goes on after a kill during the step %s',
  async (step) => {
    await on({ variant: step === 'copy' ? 'good' : 'ends' }, async (site) => {
      addLargeFile(site);
      const before = site.content();
      const target = join(step === 'copy' ? join(site.state, 'data-before') : site.data, 'large');
      // On the way back, the file goes first and then comes again. It can do so between two looks,
      // so the new one is known by its inode and its time.
      const file = `$(stat -c '%i %z' ${target} 2>/dev/null)`;
      site.killWhen(`
first="${file}"
until grep -q '"step":"${step}"' ${site.state}/state.json 2>/dev/null; do sleep 0.01; done
while [ "${file}" = "$first" ]; do :; done
until [ -e ${target} ]; do :; done`);
      await site.update();
      await poll(() => site.hasHelper).toBe(false);
      expect(readFileSync(join(site.state, 'state.json'), 'utf8')).toContain(`"step":"${step}"`);
      await goesOn(site, before);
      expect(site.usedVersion).toBe(OLD);
    });
  },
);

it.concurrent('AC-075: refuses each request that is not for the latest version', async () => {
  await on({}, async (site) => {
    const before = site.content();
    await poll(async () => (await site.view())?.can).toBe(true);
    const { startedAt } = site;
    const file = join(site.folder, 'request/request.json');
    for (const version of ['0.9.0', OLD, '1.0.5', '9.9.9']) {
      const number = site.writeRequest({ version });
      await poll(() => site.status.update).toMatchObject({
        number,
        version,
        state: 'failed',
        reason: 'refused',
      });
    }
    const last = site.status.update;
    const now = Date.now();
    for (const change of [
      { version: 'other/image:1.1.0' },
      { version: '../../data' },
      { version: '1.1.0; touch /tmp/marker' },
      { version: '$(touch /tmp/marker)' },
      { version: 'latest' },
      { image: 'other/image' },
      { number: '1' },
      { at: new Date(now - 120_000).toISOString() },
      { at: new Date(now + 60_000).toISOString() },
      { more: 'x'.repeat(2_000) },
    ]) {
      site.writeRequest(change);
      await wait(1_500);
    }
    rmSync(file);
    const real = join(site.outside, 'request');
    const at = new Date().toISOString();
    writeFileSync(real, JSON.stringify({ number: Date.now(), version: NEW, at }));
    symlinkSync(real, file);
    await wait(1_500);
    rmSync(file);
    execFileSync('mkfifo', [file]);
    await wait(1_500);
    rmSync(file);
    mkdirSync(file);
    await wait(1_500);
    expect(site.status.update).toEqual(last);
    expect(site.hasHelper).toBe(true);
    expect(existsSync('/tmp/marker')).toBe(false);
    expect(site.startedAt).toBe(startedAt);
    expect(site.content()).toEqual(before);
    // After all of these, a good one still works.
    rmSync(file, { recursive: true });
    await site.update();
    await site.runs(NEW);
  });
});

it.concurrent.each(['a link', 'a pipe'])('AC-075: does not copy %s in the data', async (kind) => {
  await on({}, async (site) => {
    const before = site.content();
    const path = join(site.data, 'extra');
    if (kind === 'a link') {
      symlinkSync(join(site.outside, 'secret'), path);
    } else {
      execFileSync('mkfifo', [path]);
    }
    await site.update();
    await failed(site, 'copy', before);
    expect(existsSync(join(site.state, 'data-before'))).toBe(false);
    expect(readFileSync(join(site.outside, 'secret'), 'utf8')).toBe('marker-outside');
    // The owner removes it and tries again.
    rmSync(path);
    await site.update();
    await site.runs(NEW);
  });
});

it.concurrent('AC-075: shows that a download failed, while Docket runs', async () => {
  await on({ isPublished: false }, async (site) => {
    const { startedAt } = site;
    const before = site.content();
    await site.update();
    await failed(site, 'download', before);
    expect(site.startedAt).toBe(startedAt);
  });
});

it.concurrent('AC-075: asks GitHub itself', async () => {
  await on({}, async (site) => {
    const { startedAt } = site;
    const before = site.content();
    await poll(async () => (await site.view())?.can).toBe(true);
    await site.killHelper();
    await site.update();
    site.latest = null;
    site.startHelper();
    await failed(site, 'no_github', before);
    expect(site.startedAt).toBe(startedAt);
  });
});

it.concurrent('AC-075, AC-076: works with a full disk', async () => {
  const filler = '/small/filler';
  await on({ state: '/small' }, async (site) => {
    const { startedAt } = site;
    const before = site.content();
    writeFileSync(filler, Buffer.alloc(120_000_000));
    await site.update();
    await failed(site, 'disk_full', before);
    expect(site.startedAt).toBe(startedAt);
    rmSync(filler);

    // Something else takes the room after the helper looked.
    site.setHook(
      `case "$when $1" in "after pull") cat /dev/zero > ${filler} 2>/dev/null; truncate -s -50K ${filler};; esac`,
    );
    await site.update();
    await poll(async () => (await site.view())?.running).toBe(NEW);
    await failed(site, 'disk_full', before);
    rmSync(filler);
  });
  // The disk is full when the new version gives its sign.
  await on({ state: '/small' }, async (site) => {
    site.setHook(
      `case "$when $* " in "after "*" up "*) cat /dev/zero > ${filler} 2>/dev/null;; esac`,
    );
    await site.update();
    await poll(() => site.status.update?.state, { timeout: 100_000 }).toBe('done');
    await site.runs(NEW);
    rmSync(filler);
  });
  await on({ disk: '/small', state: '/small', variant: 'fills' }, async (site) => {
    const before = site.content();
    // The helper starts again on the full disk.
    killAt(site, 'before', 'stop', 2);
    await site.update();
    await poll(() => site.hasHelper, { timeout: 100_000 }).toBe(false);
    site.removeHook();
    site.startHelper();
    await failed(site, 'interrupted', before);
    expect(site.isHarmed).toBe(true);
  });
});

it.concurrent(
  'R-075: gives no sign with a file that opens the server to the container',
  async () => {
    await on({}, async (site) => {
      await poll(async () => (await site.view())?.can).toBe(true);
      expect(() =>
        docker(...site.compose, 'exec', '-T', 'docket', 'touch', '/update/status/x'),
      ).toThrow(/Read-only file system/);
      await site.killHelper();
      const file = join(site.folder, 'status/status.json');
      const copy = join(site.state, 'data-before');
      for (const folder of [copy, join(site.folder, 'status/inner'), join(site.data, 'request')]) {
        mkdirSync(folder, { recursive: true });
      }
      for (const [change, problem] of [
        [(text: string) => text.replace('status:ro', 'status'), 'only read'],
        [(text: string) => `${text}      - ./:/all\n`, 'can write'],
        [(text: string) => `${text}      - ./:/all:ro\n`, 'can read'],
        [(text: string) => `${text}      - ${copy}:/copy:ro\n`, 'can read'],
        [(text: string) => `${text}      - ./status/inner:/inner\n`, 'can write'],
        [(text: string) => text.replace('./request:', './data/request:'), 'must be apart'],
        [(text: string) => text.replace(`:${OLD}`, ':latest'), 'image'],
        [(text: string) => text.replace(/ +DOCKET_UPDATE_DIR.*\n/, ''), 'no DOCKET_UPDATE_DIR'],
        [(text: string) => text.replaceAll('docket:\n', 'other:\n'), 'no service'],
        [
          (text: string) => `# image: x\n${text.replace('image: ', 'image: ${NONE:-}')}`,
          'one line',
        ],
      ] as const) {
        rmSync(file, { force: true });
        const start = site.log.length;
        site.writeCompose(change);
        site.startHelper();
        await poll(() => site.log.slice(start)).toContain(problem);
        expect(existsSync(file)).toBe(false);
        await site.killHelper();
      }
      site.writeCompose();
      site.startHelper();
      await poll(() => existsSync(file)).toBe(true);
    });
  },
);
