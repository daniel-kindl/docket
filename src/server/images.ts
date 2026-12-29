// The files of the images and of the items of the Dump: received from a stream, checked by their
// content, and stored by number. Each of the two has a folder and numbers of its own.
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
  writeFileSync,
} from 'node:fs';
import { copyFile, open, readFile, rm, type FileHandle } from 'node:fs/promises';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import sharp from 'sharp';
import { FILE_LIMIT } from '../shared/schemas.ts';
import { Refusal } from './errors.ts';
import { isDiskFull } from './failure.ts';
import { isComplete, readFormat } from './formats.ts';

/** The names that this module gives. Other files in the folder are not from Docket. */
const OWN_NAME = /^(?:new-[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}|[1-9]\d*(?:\.webp)?)$/;
const PREVIEW_SIDE = 1_568;
const PREVIEW_PIXELS = 50_000_000;
/**
 * The decoder needs an interlaced image in memory as a whole. With 16 bits for each color, the
 * largest one would need 400 MB, and Docket has 512 MB (SPEC.md, R-047 and R-062).
 */
const INTERLACED_BYTES = 250_000_000;

// The computer at home has little memory, and only one preview is made at a time.
sharp.cache(false);
sharp.concurrency(1);

/** A received file under a name of its own. Only an image has a width and a height. */
export interface NewFile {
  path: string;
  type: string;
  size: number;
  width: number | null;
  height: number | null;
  preview: Buffer | undefined;
}

/** A checked image. */
export interface NewImage extends NewFile {
  width: number;
  height: number;
}

/** What the database says about a stored file. */
export interface Stored {
  number: number;
  preview: 0 | 1;
}

type ImageFacts = Pick<NewImage, 'type' | 'width' | 'height' | 'preview'>;

/** What stays of a file that is not a complete image. It is only for download. */
const OTHER = {
  type: 'application/octet-stream',
  width: null,
  height: null,
  preview: undefined,
} as const;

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

/**
 * Reads what a client sends and forgets it. A client that still sends does not read the answer. More
 * than `most` bytes are not read.
 */
async function skip(body: ReadableStream<Uint8Array> | null, most: number): Promise<void> {
  let size = 0;
  for await (const chunk of body ?? []) {
    size += chunk.length;
    if (size > most) {
      break;
    }
  }
}

/** Opens a file, and closes it also after an error. A full sync makes it survive a crash. */
function withSync(path: string, flags: 'r' | 'w', work: (file: number) => void): void {
  const file = openSync(path, flags, 0o600);
  try {
    work(file);
    fsyncSync(file);
  } finally {
    closeSync(file);
  }
}

/** The end of the last preview in the queue. There is one queue for all folders. */
let previews: Promise<unknown> = Promise.resolve();

export class FileStore {
  /** What the owner deleted during a copy. Without a copy, there is no list. */
  private held: number[] | undefined;

  constructor(readonly folder: string) {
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
    return this.take(body, limit, async (path, size, start) =>
      store({ path, size, ...(await this.inspect(path, start)) }),
    );
  }

  /** Like `receive`, for a file of any type. Only an empty one is refused for its content. */
  async receiveAny<Result>(
    body: ReadableStream<Uint8Array> | null,
    limit: number,
    store: (file: NewFile) => Result,
  ): Promise<Result> {
    return this.take(body, limit, async (path, size, start) => {
      if (size === 0) {
        throw new Refusal('invalid_input', 'The file is empty.', 'Send a file with content.');
      }
      return store({ path, size, ...(await this.inspectAny(path, start)) });
    });
  }

  private async take<Result>(
    body: ReadableStream<Uint8Array> | null,
    limit: number,
    use: (path: string, size: number, start: Buffer) => Promise<Result>,
  ): Promise<Result> {
    const path = join(this.folder, `new-${randomUUID()}`);
    const file = await open(path, 'wx', 0o600).catch(async (error: unknown) => {
      // A client that goes away must not hide why there is no file.
      await skip(body, limit + FILE_LIMIT).catch(() => undefined);
      throw error;
    });
    try {
      const { size, start } = await this.write(file, body, limit);
      return await use(path, size, start);
    } finally {
      await rm(path, { force: true });
    }
  }

  /** A file that does not say that it is an image stays on the disk, and is not read again. */
  private async inspectAny(path: string, start: Buffer): Promise<ImageFacts | typeof OTHER> {
    if (readFormat(start) === undefined) {
      return OTHER;
    }
    try {
      return await this.inspect(path, start);
    } catch (error) {
      if (error instanceof Refusal && error.code === 'wrong_type') {
        return OTHER;
      }
      throw error;
    }
  }

  /** Writes and closes the file. */
  private async write(
    file: FileHandle,
    body: ReadableStream<Uint8Array> | null,
    limit: number,
  ): Promise<{ size: number; start: Buffer }> {
    let size = 0;
    let start = Buffer.alloc(0);
    let fullDisk: Error | undefined;
    try {
      for await (const chunk of body ?? []) {
        size += chunk.length;
        if (size <= limit) {
          try {
            if (fullDisk === undefined) {
              await file.writeFile(chunk);
            }
          } catch (error) {
            if (!isDiskFull(error)) {
              throw error;
            }
            fullDisk = error;
          }
          start = start.length < 16 ? Buffer.concat([start, chunk]).subarray(0, 16) : start;
        } else if (size > limit + FILE_LIMIT) {
          break;
        }
        // A client that still sends does not read the answer, so the rest of the file is read too,
        // also when the disk is full.
      }
      await file.sync();
    } finally {
      await file.close();
    }
    if (fullDisk !== undefined) {
      throw fullDisk;
    }
    if (size > limit) {
      throw tooLarge(limit);
    }
    return { size, start };
  }

  private async inspect(path: string, start: Buffer): Promise<ImageFacts> {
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

      // The decoder forgives a missing end, and an image without a preview is never decoded.
      if (!isComplete(await readFile(path), format)) {
        throw wrongType();
      }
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
    const preview = previews.then(draw);
    previews = preview.catch(() => undefined);
    return preview;
  }

  /**
   * Gives the files of a new image their number. It runs in the transaction that stores the row.
   * If this or the transaction fails, `remove` must follow, because the number is used again.
   */
  private keep(file: NewFile, number: number): void {
    const { path, preview } = file;
    if (preview !== undefined) {
      withSync(this.path(number, true), 'w', (file) => {
        writeFileSync(file, preview);
      });
    }
    renameSync(path, this.path(number));
    // The names must survive a crash of the machine too.
    withSync(this.folder, 'r', () => undefined);
  }

  /**
   * Runs `change`, which stores the row of a new file and gives the number of the row to `keep`.
   * When the change fails, nothing stays under this number, because the next file gets it.
   */
  store<Result>(
    file: NewFile,
    change: (keep: (number: number) => void) => Result,
    known: () => number[],
  ): Result {
    let kept: number | undefined;
    try {
      return change((number) => {
        kept = number;
        this.keep(file, number);
      });
    } catch (error) {
      // An error after the change is stored, such as in `onChange`, does not take the file back.
      if (kept !== undefined && !known().includes(kept)) {
        this.remove([kept]);
      }
      throw error;
    }
  }

  /** From now on, the files of deleted images stay until `release`. */
  hold(): void {
    this.held = [];
  }

  release(): void {
    const numbers = this.held ?? [];
    this.held = undefined;
    this.remove(numbers);
  }

  /** The owner deleted these images. */
  removeDeleted(numbers: number[]): void {
    if (this.held === undefined) {
      this.remove(numbers);
    } else {
      this.held.push(...numbers);
    }
  }

  /** Copies a file and its preview, and returns their new paths. It fails when one is missing. */
  async copy({ number, preview }: Stored, folder: string): Promise<string[]> {
    const names = preview === 1 ? [String(number), `${number}.webp`] : [String(number)];
    const paths = names.map((name) => join(folder, name));
    for (const [index, name] of names.entries()) {
      await copyFile(join(this.folder, name), paths[index] ?? '');
    }
    return paths;
  }

  /** Removes the files at once. After a failed change, the next image gets the same number. */
  remove(numbers: number[]): void {
    for (const number of numbers) {
      rmSync(this.path(number, true), { force: true });
      rmSync(this.path(number), { force: true });
    }
  }

  /** Removes what a crash left behind: files that belong to no image. */
  clean(numbers: number[]): void {
    const known = new Set(numbers.flatMap((number) => [String(number), `${number}.webp`]));
    for (const name of readdirSync(this.folder)) {
      if (OWN_NAME.test(name) && !known.has(name)) {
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
