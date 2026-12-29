// Copies the data folder and puts it back (SPEC.md, R-075, R-076). A program in the container
// could have written anything into it, so this follows no link and opens no special file.
import { constants, type Stats } from 'node:fs';
import { chmod, lstat, mkdir, open, readdir, rmdir, unlink, utimes } from 'node:fs/promises';
import { join } from 'node:path';
import { syncFolder } from '../shared/exchange.ts';

const { O_RDONLY, O_NOFOLLOW, O_NONBLOCK } = constants;
const MODE = 0o7777;
const CHUNK = 1 << 20;

/** The size of a folder on the disk, in bytes. What this cannot copy counts nothing. */
export async function sizeOf(path: string): Promise<number> {
  const stat = await lstat(path).catch(() => undefined);
  if (stat?.isDirectory() !== true) {
    return stat?.isFile() === true ? stat.size : 0;
  }
  let size = 4_096;
  for (const name of await readdir(path)) {
    size += await sizeOf(join(path, name));
  }
  return size;
}

function checkOwner({ uid, gid }: Stats, path: string): void {
  if (uid !== process.getuid?.() || gid !== process.getgid?.()) {
    throw new Error(`${path} belongs to another user or group than the helper.`);
  }
}

async function copyFile(from: string, to: string): Promise<void> {
  const source = await open(from, O_RDONLY | O_NOFOLLOW | O_NONBLOCK);
  try {
    const stat = await source.stat();
    if (!stat.isFile()) {
      throw new Error(`${from} is not a file.`);
    }
    checkOwner(stat, from);
    const target = await open(to, 'wx', 0o600);
    try {
      const chunk = Buffer.allocUnsafe(CHUNK);
      for (;;) {
        const { bytesRead } = await source.read(chunk, 0, CHUNK, null);
        if (bytesRead === 0) {
          break;
        }
        await target.writeFile(chunk.subarray(0, bytesRead));
      }
      await target.chmod(stat.mode & MODE);
      await target.utimes(stat.atime, stat.mtime);
      await target.sync();
    } finally {
      await target.close();
    }
  } finally {
    await source.close();
  }
}

/** Copies what is in one folder into another one, which is empty. */
export async function copyFolder(from: string, to: string): Promise<void> {
  const stat = await lstat(from);
  if (!stat.isDirectory()) {
    throw new Error(`${from} is not a folder.`);
  }
  checkOwner(stat, from);
  for (const entry of await readdir(from, { withFileTypes: true })) {
    const [source, target] = [join(from, entry.name), join(to, entry.name)];
    if (entry.isDirectory()) {
      await mkdir(target, { mode: 0o700 });
      await copyFolder(source, target);
    } else if (entry.isFile()) {
      await copyFile(source, target);
    } else {
      throw new Error(`${source} is a link or a special file.`);
    }
  }
  await chmod(to, stat.mode & MODE);
  await utimes(to, stat.atime, stat.mtime);
  await syncFolder(to);
}

/** Removes what is in a folder. A link goes, and what it leads to stays. */
export async function emptyFolder(path: string): Promise<void> {
  await chmod(path, 0o700);
  for (const entry of await readdir(path, { withFileTypes: true })) {
    const inner = join(path, entry.name);
    if (entry.isDirectory()) {
      await emptyFolder(inner);
      await rmdir(inner);
    } else {
      await unlink(inner);
    }
  }
}
