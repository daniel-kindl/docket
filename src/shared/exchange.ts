// Files between the container and the helper. The reader does not trust the writer.
import { constants } from 'node:fs';
import { open, rename, unlink } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import type { z } from 'zod';

const LIMIT = 1_000;

/** The content of a small regular file, or undefined. It follows no link and waits for no pipe. */
export async function readSmall<T extends z.ZodType>(
  path: string,
  schema: T,
): Promise<z.output<T> | undefined> {
  const { O_RDONLY, O_NOFOLLOW, O_NONBLOCK } = constants;
  const file = await open(path, O_RDONLY | O_NOFOLLOW | O_NONBLOCK).catch(() => undefined);
  if (file === undefined) {
    return undefined;
  }
  try {
    const { size } = await file.stat().then((stat) => (stat.isFile() ? stat : { size: Infinity }));
    if (size > LIMIT) {
      return undefined;
    }
    // The writer can make it longer in the meantime.
    const { bytesRead, buffer } = await file.read(Buffer.alloc(LIMIT + 1), 0, LIMIT + 1, 0);
    if (bytesRead > LIMIT) {
      return undefined;
    }
    return schema.safeParse(JSON.parse(buffer.toString('utf8', 0, bytesRead))).data;
  } catch {
    return undefined;
  } finally {
    await file.close();
  }
}

let count = 0;

/** Writes the whole file or nothing, also when the power fails. */
export async function writeWhole(path: string, content: string, mode = 0o644): Promise<void> {
  const next = join(dirname(path), `.${basename(path)}.${process.pid}-${(count += 1)}.next`);
  // One that a stop left behind.
  await unlink(next).catch(() => undefined);
  try {
    const file = await open(next, 'wx', mode);
    try {
      await file.writeFile(content);
      await file.chmod(mode);
      await file.sync();
    } finally {
      await file.close();
    }
    await rename(next, path);
  } catch (error) {
    await unlink(next).catch(() => undefined);
    throw error;
  }
  await syncFolder(dirname(path));
}

export async function syncFolder(path: string): Promise<void> {
  const folder = await open(path, constants.O_RDONLY | constants.O_DIRECTORY);
  try {
    await folder.sync();
  } finally {
    await folder.close();
  }
}
