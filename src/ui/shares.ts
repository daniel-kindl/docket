// What the phone shared and the server does not have yet. The worker adds a share, and the page
// removes it after the save. Both use the storage of the browser.

interface SharedFile {
  /** With the same one, the server stores the file once, also after a lost answer. */
  request: string;
  file: File;
}

export interface Share {
  number: number;
  /** New with each change, so that a page knows when another one changed the share. */
  revision: string;
  /** As the one of a file, for the item with this text. */
  request: string;
  text: string;
  /** Without the files that the server has. */
  files: SharedFile[];
  /** The item, when the server has a part of the share. */
  item?: number;
}

/** The share that a page has. Without a revision, the browser refused a change of the page. */
export type KnownShare = Omit<Share, 'revision'> & { revision: string | undefined };

export const newId = (): string => crypto.randomUUID();

type MaybeShare = Share | undefined;

const STORE = 'shares';

async function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const opening = indexedDB.open('docket-shares', 1);
    opening.onupgradeneeded = () => {
      opening.result.createObjectStore(STORE, { keyPath: 'number', autoIncrement: true });
    };
    opening.onsuccess = () => {
      resolve(opening.result);
    };
    opening.onerror = () => {
      reject(new Error('The browser does not open its storage.'));
    };
  });
}

/** Runs one step, and ends when the browser has stored it. */
async function run<Result>(
  mode: IDBTransactionMode,
  step: (store: IDBObjectStore) => IDBRequest<Result>,
): Promise<Result> {
  const database = await open();
  try {
    return await new Promise((resolve, reject) => {
      const transaction = database.transaction(STORE, mode);
      const request = step(transaction.objectStore(STORE));
      transaction.oncomplete = () => {
        resolve(request.result);
      };
      transaction.onabort = () => {
        reject(new Error('The browser did not store the share.'));
      };
    });
  } finally {
    database.close();
  }
}

export async function addShare(text: string, files: File[]): Promise<void> {
  const share: Omit<Share, 'number'> = {
    revision: newId(),
    request: newId(),
    text,
    files: files.map((file) => ({ request: newId(), file })),
  };
  await run('readwrite', (store) => store.add(share));
}

/** The oldest share, or none. */
export async function firstShare(): Promise<Share | undefined> {
  const [share] = await run('readonly', (store) => store.getAll(null, 1) as IDBRequest<Share[]>);
  return share;
}

const isSame = (known: KnownShare, stored: Share | undefined): boolean =>
  known.revision === undefined || stored?.revision === known.revision;

/** Whether no other page changed, saved or cancelled the share. */
export async function isCurrent(known: KnownShare): Promise<boolean> {
  return isSame(
    known,
    await run('readonly', (store) => store.get(known.number) as IDBRequest<MaybeShare>),
  );
}

/** Runs a change of the share, when no other page changed it. Returns whether it did. */
async function runOn(
  known: KnownShare,
  change: (store: IDBObjectStore, stored: Share) => void,
): Promise<boolean> {
  let isDone = false;
  await run('readwrite', (store) => {
    const reading = store.get(known.number) as IDBRequest<MaybeShare>;
    reading.onsuccess = () => {
      if (reading.result !== undefined && isSame(known, reading.result)) {
        change(store, reading.result);
        isDone = true;
      }
    };
    return reading;
  });
  return isDone;
}

export async function changeShare(known: KnownShare, change: Partial<Share>): Promise<boolean> {
  return runOn(known, (store, stored) => {
    store.put({ ...stored, ...change });
  });
}

/** A share that another page changed stays. */
export async function removeShare(known: KnownShare): Promise<void> {
  await runOn(known, (store) => {
    store.delete(known.number);
  });
}
