// The files of the images: received from a stream, checked by their content, and stored by number.
import { randomUUID } from 'node:crypto';
import {
  closeSync,
  createReadStream,
  existsSync,
  fsyncSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeSync,
} from 'node:fs';
import { open, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import sharp from 'sharp';
import { FILE_LIMIT } from '../shared/schemas.ts';
import { Refusal } from './errors.ts';

const PREVIEW_SIDE = 1_568;
const PREVIEW_PIXELS = 50_000_000;
/**
 * The decoder needs an interlaced image in memory as a whole. With 16 bits for each color, the
 * largest one would need 400 MB, and Docket has 512 MB (SPEC.md, R-062).
 */
const INTERLACED_BYTES = 250_000_000;

// The computer at home has little memory, and only one preview is made at a time.
sharp.cache(false);
sharp.concurrency(1);

/** A checked image in a file with a name of its own. */
export interface NewImage {
  path: string;
  type: string;
  size: number;
  width: number;
  height: number;
  preview: Buffer | undefined;
}

type Format = 'png' | 'jpeg' | 'gif' | 'webp';

/** The format that the first bytes say. The browser of the owner goes by them too. */
function readFormat(start: Buffer): Format | undefined {
  if (start.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'))) {
    return 'png';
  }
  if (start.subarray(0, 3).equals(Buffer.from('ffd8ff', 'hex'))) {
    return 'jpeg';
  }
  const text = start.toString('latin1');
  if (/^GIF8[79]a/.test(text)) {
    return 'gif';
  }
  return /^RIFF[^]{4}WEBP/.test(text) ? 'webp' : undefined;
}

function wrongType(): Refusal {
  return new Refusal(
    'wrong_type',
    'This is not a complete PNG, JPEG, GIF or WebP image.',
    'Send an image in one of these formats.',
  );
}

function tooLarge(limit: number): Refusal {
  const bytes = limit.toLocaleString('en-US');
  return new Refusal('too_large', `The file has more than ${bytes} bytes.`, 'Send a smaller one.');
}

function sync(path: string): void {
  const file = openSync(path, 'r');
  fsyncSync(file);
  closeSync(file);
}

export class ImageFiles {
  /** The end of the last preview in the queue. */
  private previews: Promise<unknown> = Promise.resolve();

  constructor(private readonly folder: string) {
    mkdirSync(folder, { recursive: true, mode: 0o700 });
  }

  private path(number: number, isPreview = false): string {
    return join(this.folder, isPreview ? `${number}.webp` : String(number));
  }

  /**
   * Receives an image and gives it to `store`, which keeps it. Nothing stays of an image that is
   * refused, here or by `store`.
   */
  async receive<Result>(
    body: ReadableStream<Uint8Array> | null,
    limit: number,
    store: (image: NewImage) => Result,
  ): Promise<Result> {
    const path = join(this.folder, `new-${randomUUID()}`);
    try {
      const { size, start } = await this.write(path, body, limit);
      return store({ path, size, ...(await this.inspect(path, start)) });
    } finally {
      await rm(path, { force: true });
    }
  }

  private async write(
    path: string,
    body: ReadableStream<Uint8Array> | null,
    limit: number,
  ): Promise<{ size: number; start: Buffer }> {
    const file = await open(path, 'wx', 0o600);
    let size = 0;
    let start = Buffer.alloc(0);
    try {
      for await (const chunk of body ?? []) {
        size += chunk.length;
        if (size <= limit) {
          await file.writeFile(chunk);
          start = start.length < 16 ? Buffer.concat([start, chunk]).subarray(0, 16) : start;
        } else if (size > limit + FILE_LIMIT) {
          break;
        }
        // A client that still sends does not read the answer, so the rest of the file is read too.
      }
      await file.sync();
    } finally {
      await file.close();
    }
    if (size > limit) {
      throw tooLarge(limit);
    }
    return { size, start };
  }

  private async inspect(
    path: string,
    start: Buffer,
  ): Promise<Pick<NewImage, 'type' | 'width' | 'height' | 'preview'>> {
    const format = readFormat(start);
    if (format === undefined) {
      throw wrongType();
    }
    try {
      // This reads only the head of the file.
      const facts = await sharp(path, { limitInputPixels: false }).metadata();
      const { width, height } = facts.autoOrient;
      const bytes = width * height * facts.channels * (facts.depth === 'ushort' ? 2 : 1);
      const isSmall =
        width * height <= PREVIEW_PIXELS && (!facts.isProgressive || bytes <= INTERLACED_BYTES);

      const preview = isSmall ? await this.drawPreview(path) : undefined;
      return { type: `image/${format}`, width, height, preview };
    } catch {
      throw wrongType();
    }
  }

  private async drawPreview(path: string): Promise<Buffer> {
    const draw = async (): Promise<Buffer> =>
      sharp(path, { limitInputPixels: PREVIEW_PIXELS })
        .autoOrient()
        .resize({
          width: PREVIEW_SIDE,
          height: PREVIEW_SIDE,
          fit: 'inside',
          withoutEnlargement: true,
        })
        .webp()
        .toBuffer();
    const preview = this.previews.then(draw);
    this.previews = preview.catch(() => undefined);
    return preview;
  }

  /** Gives the files of a new image their number. It runs in the transaction that stores the row. */
  keep(image: NewImage, number: number): void {
    if (image.preview !== undefined) {
      const file = openSync(this.path(number, true), 'w', 0o600);
      writeSync(file, image.preview);
      fsyncSync(file);
      closeSync(file);
    }
    renameSync(image.path, this.path(number));
    // The names must survive a crash of the machine too.
    sync(this.folder);
  }

  remove(numbers: number[]): void {
    for (const number of numbers) {
      rmSync(this.path(number), { force: true });
      rmSync(this.path(number, true), { force: true });
    }
  }

  /** Removes what a crash left behind: files that belong to no image. */
  clean(numbers: number[]): void {
    const known = new Set(numbers.flatMap((number) => [String(number), `${number}.webp`]));
    for (const name of readdirSync(this.folder)) {
      if (!known.has(name)) {
        rmSync(join(this.folder, name));
      }
    }
  }

  has(number: number): boolean {
    return existsSync(this.path(number));
  }

  read(number: number): ReadableStream {
    return Readable.toWeb(createReadStream(this.path(number))) as ReadableStream;
  }

  readPreview(number: number): Buffer<ArrayBuffer> | undefined {
    const path = this.path(number, true);
    return existsSync(path) ? readFileSync(path) : undefined;
  }
}
