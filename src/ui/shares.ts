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
  /** The project that the owner chose. */
  project?: string;
  /** Without the files that the server has. */
  files: SharedFile[];
  /** The item, when the server has a part of the share. */
  item?: number;
  /** A save sent it, but got no clear answer. Only the same save again shows what exists. */
  unclear?: string | undefined;
}

export type ShareContent = Omit<Share, 'revision'>;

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

/** Whether no other page changed, saved or cancelled the share since this revision. */
export async function isCurrent(number: number, revision: string): Promise<boolean> {
  const stored = await run('readonly', (store) => store.get(number) as IDBRequest<MaybeShare>);
  return stored?.revision === revision;
}

/** Runs a change of the share, when it still has this revision. Returns whether it did. */
async function runOn(
  number: number,
  revision: string,
  change: (store: IDBObjectStore) => void,
): Promise<boolean> {
  let isDone = false;
  await run('readwrite', (store) => {
    const reading = store.get(number) as IDBRequest<MaybeShare>;
    reading.onsuccess = () => {
      if (reading.result?.revision === revision) {
        change(store);
        isDone = true;
      }
    };
    return reading;
  });
  return isDone;
}

export async function changeShare(revision: string, share: Share): Promise<boolean> {
  return runOn(share.number, revision, (store) => {
    store.put(share);
  });
}

/** A share that another page changed stays. */
export async function removeShare(number: number, revision: string): Promise<void> {
  await runOn(number, revision, (store) => {
    store.delete(number);
  });
}
