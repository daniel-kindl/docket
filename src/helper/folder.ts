// Copies the data folder and puts it back (SPEC.md, R-075, R-076). A program in the container
// could have written anything into it, and writes on while Docket runs. So this holds each folder
// open and goes on from there, follows no link, opens no special file, and keeps each name as
// bytes, because two names can be the same text.
import { constants, type Stats } from 'node:fs';
import {
  chmod,
  type FileHandle,
  lstat,
  mkdir,
  open,
  readdir,
  rmdir,
  unlink,
} from 'node:fs/promises';
import { join } from 'node:path';

const { O_RDONLY, O_NOFOLLOW, O_NONBLOCK, O_DIRECTORY } = constants;
const MODE = 0o7777;
const CHUNK = 1 << 20;

async function inFolder<T>(
  path: string | Buffer,
  work: (folder: FileHandle) => Promise<T>,
): Promise<T> {
  const folder = await open(path, O_RDONLY | O_DIRECTORY | O_NOFOLLOW);
  try {
    return await work(folder);
  } finally {
    await folder.close();
  }
}

/** The path of an open folder, also after somebody put another one in its place. */
const pathOf = ({ fd }: FileHandle): string => `/proc/self/fd/${fd}/`;

const inside = (folder: FileHandle, name: Buffer): Buffer =>
  Buffer.concat([Buffer.from(pathOf(folder)), name]);

/** The size of a folder on the disk, in bytes. What this cannot read counts nothing. */
export async function sizeOf(path: string | Buffer): Promise<number> {
  return inFolder(path, async (folder) => {
    let size = 4_096;
    for (const name of await readdir(pathOf(folder), { encoding: 'buffer' })) {
      const inner = inside(folder, name);
      const stat = await lstat(inner).catch(() => undefined);
      if (stat?.isDirectory() === true) {
        size += await sizeOf(inner);
      } else if (stat?.isFile() === true) {
        size += stat.size;
      }
    }
    return size;
  }).catch(() => 0);
}

function checkOwner({ uid, gid }: Stats, shown: string): void {
  if (uid !== process.getuid?.() || gid !== process.getgid?.()) {
    throw new Error(`${shown} belongs to another user or group than the helper.`);
  }
}

async function copyFile(from: Buffer, to: Buffer, shown: string): Promise<void> {
  const source = await open(from, O_RDONLY | O_NOFOLLOW | O_NONBLOCK);
  try {
    const stat = await source.stat();
    if (!stat.isFile()) {
      throw new Error(`${shown} is not a file.`);
    }
    checkOwner(stat, shown);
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

async function copyInside(from: FileHandle, to: FileHandle, shown: string): Promise<void> {
  const stat = await from.stat();
  checkOwner(stat, shown);
  for (const entry of await readdir(pathOf(from), { withFileTypes: true, encoding: 'buffer' })) {
    const [source, target] = [inside(from, entry.name), inside(to, entry.name)];
    const shownEntry = join(shown, entry.name.toString());
    if (entry.isDirectory()) {
      await mkdir(target, { mode: 0o700 });
      await inFolder(source, async (inner) =>
        inFolder(target, async (copy) => copyInside(inner, copy, shownEntry)),
      );
    } else if (entry.isFile()) {
      await copyFile(source, target, shownEntry);
    } else {
      throw new Error(`${shownEntry} is a link or a special file.`);
    }
  }
  await to.chmod(stat.mode & MODE);
  await to.utimes(stat.atime, stat.mtime);
  await to.sync();
}

/** Copies what is in one folder into another one, which is empty. */
export async function copyFolder(from: string, to: string): Promise<void> {
  await inFolder(from, async (source) =>
    inFolder(to, async (target) => copyInside(source, target, from)),
  );
}

/** Removes what is in a folder. A link goes, and what it leads to stays. Docket stands still. */
export async function emptyFolder(path: string | Buffer): Promise<void> {
  await chmod(path, 0o700);
  await inFolder(path, async (folder) => {
    for (const entry of await readdir(pathOf(folder), {
      withFileTypes: true,
      encoding: 'buffer',
    })) {
      const inner = inside(folder, entry.name);
      if (entry.isDirectory()) {
        await emptyFolder(inner);
        await rmdir(inner);
      } else {
        await unlink(inner);
      }
    }
  });
}
