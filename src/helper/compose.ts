// The service of Docket in Docker Compose. The compose file is out of reach of the container, so
// it is the configuration of the helper too: it names the image and the folders.
import { spawn } from 'node:child_process';
import { constants } from 'node:fs';
import { access, readFile, realpath, stat, statfs } from 'node:fs/promises';
import { dirname, sep } from 'node:path';
import { z } from 'zod';
import { writeWhole } from '../shared/exchange.ts';

const SECOND = 1_000;
const MINUTE = 60 * SECOND;
/** The ending of an image that has a version. */
const TAGGED = /^(.+):(\d+\.\d+\.\d+)$/;

const volume = z.object({
  type: z.string(),
  source: z.string().optional(),
  target: z.string(),
  read_only: z.boolean().optional(),
});
const project = z.object({
  services: z.record(
    z.string(),
    z.object({
      image: z.string().regex(TAGGED),
      environment: z.record(z.string(), z.string().nullable()).optional(),
      volumes: z.array(volume).optional(),
    }),
  ),
});
const container = z.object({
  State: z.string(),
  Image: z.string(),
});

export interface Setup {
  /** The image without its version. */
  image: string;
  version: string;
  data: string;
  request: string;
  status: string;
}

class CommandError extends Error {
  constructor(
    command: string,
    readonly output: string,
  ) {
    super(`${command} failed: ${output.slice(-2_000)}`);
  }
}

/** Whether something failed because the disk is full. */
export function isDiskFull(error: unknown): boolean {
  if (error instanceof CommandError) {
    return /no space left on device|disk quota exceeded/i.test(error.output);
  }
  const code = error instanceof Error && 'code' in error ? error.code : undefined;
  return code === 'ENOSPC' || code === 'EDQUOT';
}

async function docker(args: string[], timeout: number): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn('docker', args, { stdio: ['ignore', 'pipe', 'pipe'], timeout });
    let [out, errors] = ['', ''];
    child.stdout.on('data', (chunk: Buffer) => (out += chunk.toString()));
    child.stderr.on('data', (chunk: Buffer) => (errors += chunk.toString()));
    child.on('error', reject);
    child.on('close', (code) => {
      if (code === 0) {
        resolve(out);
      } else {
        reject(new CommandError(`docker ${args.join(' ')}`, errors));
      }
    });
  });
}

const isInside = (path: string, folder: string): boolean =>
  path === folder || path.startsWith(folder.endsWith(sep) ? folder : folder + sep);

const overlap = (one: string, other: string): boolean =>
  isInside(one, other) || isInside(other, one);

export class Compose {
  constructor(
    private readonly file: string,
    private readonly service: string,
  ) {}

  /** What the compose file says now. It throws when the helper cannot work with it. */
  async read(own: string[]): Promise<Setup> {
    const text = await this.compose(['config', '--format', 'json'], MINUTE);
    const service = project.parse(JSON.parse(text)).services[this.service];
    if (service === undefined) {
      throw new Error(`${this.file} has no service ${this.service}.`);
    }
    const [, image = '', version = ''] = TAGGED.exec(service.image) ?? [];
    const environment = service.environment ?? {};
    const folder = environment['DOCKET_UPDATE_DIR'];
    if (typeof folder !== 'string') {
      throw new Error('The service has no DOCKET_UPDATE_DIR.');
    }
    const binds = await Promise.all(
      (service.volumes ?? []).map(async ({ type, source, target, read_only }) => ({
        source: type === 'bind' && source !== undefined ? await realpath(source) : undefined,
        target,
        isWritable: read_only !== true,
      })),
    );
    const find = (target: string, isWritable: boolean): string => {
      const found = binds.find((bind) => bind.target === target);
      if (found?.source === undefined || found.isWritable !== isWritable) {
        const access = isWritable ? 'write' : 'only read';
        throw new Error(
          `${target} must be a folder of this server that the container can ${access}.`,
        );
      }
      return found.source;
    };
    const setup = {
      image,
      version,
      data: find(environment['DOCKET_DATA'] ?? '/data', true),
      request: find(`${folder}/request`, true),
      status: find(`${folder}/status`, false),
    };
    // Who can write one of these from the container can do more than ask for an update.
    const secret = await Promise.all([this.file, ...own].map(async (path) => realpath(path)));
    for (const { source, isWritable } of binds) {
      const open = [setup.status, ...secret].find(
        (path) => source !== undefined && isWritable && overlap(path, source),
      );
      if (open !== undefined) {
        throw new Error(`The container can write ${open}.`);
      }
      const seen = secret.find((path) => source !== undefined && overlap(path, source));
      if (seen !== undefined) {
        throw new Error(`The container can read ${seen}.`);
      }
    }
    if (overlap(setup.data, setup.request)) {
      throw new Error(`${setup.data} and ${setup.request} must be apart.`);
    }
    return setup;
  }

  /** Changes the version in the one line of the compose file that names the image. */
  async setVersion({ image }: Setup, version: string): Promise<void> {
    const text = await readFile(this.file, 'utf8');
    const { line, index } = this.findImage(text, image);
    const next = line.replace(/:\d+\.\d+\.\d+/, `:${version}`);
    if (next !== line) {
      const changed = text.slice(0, index) + next + text.slice(index + line.length);
      const file = await realpath(this.file);
      await writeWhole(file, changed, (await stat(file)).mode & 0o777);
    }
  }

  /** Fails before the update when `setVersion` could not do its work later. */
  async checkFile({ image }: Setup): Promise<void> {
    this.findImage(await readFile(this.file, 'utf8'), image);
    await access(dirname(await realpath(this.file)), constants.W_OK);
  }

  private findImage(text: string, image: string): { line: string; index: number } {
    const name = image.replaceAll(/[.*+?^${}()|[\]\\]/g, String.raw`\$&`);
    const lines = [
      ...text.matchAll(
        new RegExp(`^ *image: *(["']?)${name}:\\d+\\.\\d+\\.\\d+\\1(?= *(?:#|\\r?$))`, 'gm'),
      ),
    ];
    const [found] = lines;
    if (found === undefined || lines.length > 1) {
      throw new Error(`${this.file} must have exactly one line with ${image} and its version.`);
    }
    return { line: found[0], index: found.index };
  }

  /** The bytes that an image takes, for a guess about the next one. */
  async imageSize({ image, version }: Setup): Promise<number> {
    const text = await docker(
      ['image', 'inspect', '--format', '{{.Size}}', `${image}:${version}`],
      MINUTE,
    );
    return Number(text);
  }

  /** The free bytes where Docker keeps its images, and the disk that they are on. */
  async imageRoom(): Promise<{ free: number; device: number }> {
    const root = (await docker(['info', '--format', '{{.DockerRootDir}}'], MINUTE)).trim();
    return roomOf(root);
  }

  async download({ image }: Setup, version: string): Promise<void> {
    await docker(['pull', '--quiet', `${image}:${version}`], 30 * MINUTE);
  }

  /** Stops the container. When it returns, no program in it can write the data any more. */
  async stop(): Promise<void> {
    await this.compose(['stop', this.service], 2 * MINUTE);
    const states = await this.states();
    if (states.some(({ State }) => State !== 'exited' && State !== 'created')) {
      throw new Error('The container still runs.');
    }
  }

  /** Starts the version of the compose file. The image is there already. */
  async start(): Promise<void> {
    await this.compose(
      ['up', '--detach', '--no-deps', '--no-build', '--pull', 'never', this.service],
      2 * MINUTE,
    );
  }

  /** Whether the container of this version runs, and did not end. */
  async runs({ image }: Setup, version: string): Promise<boolean> {
    const states = await this.states();
    return states.some(
      ({ State, Image }) => State === 'running' && Image === `${image}:${version}`,
    );
  }

  private async states(): Promise<z.output<typeof container>[]> {
    const text = await this.compose(['ps', '--all', '--format', 'json', this.service], MINUTE);
    return text
      .split('\n')
      .filter((line) => line !== '')
      .map((line) => container.parse(JSON.parse(line)));
  }

  private async compose(args: string[], timeout: number): Promise<string> {
    return docker(
      ['compose', '--project-directory', dirname(this.file), '--file', this.file, ...args],
      timeout,
    );
  }
}

export async function roomOf(path: string): Promise<{ free: number; device: number }> {
  const { bavail, bsize } = await statfs(path);
  return { free: bavail * bsize, device: (await stat(path)).dev };
}
