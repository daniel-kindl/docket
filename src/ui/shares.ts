// What the phone shared and the server does not have yet. The worker adds a share, and the page
// removes it after the save. Both use the storage of the browser.

export interface Share {
  number: number;
  text: string;
  /** Without the files that the server has. */
  files: File[];
  /** The item, when the server has a part of the share. */
  item?: number;
}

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
  await run('readwrite', (store) => store.add({ text, files }));
}

/** The oldest share, or none. */
export async function firstShare(): Promise<Share | undefined> {
  const [share] = await run('readonly', (store) => store.getAll(null, 1) as IDBRequest<Share[]>);
  return share;
}

/**
 * Whether the browser still has the share as this page knows it. Another page can have saved or
 * cancelled it.
 */
export async function hasShare({ number, item }: Share): Promise<boolean> {
  const stored = await run('readonly', (store) => store.get(number) as IDBRequest<MaybeShare>);
  return stored !== undefined && stored.item === item;
}

/** Changes a share, but not one that another page saved or cancelled. */
export async function changeShare(
  { number, item }: Share,
  change: Partial<Omit<Share, 'number'>>,
): Promise<void> {
  await run('readwrite', (store) => {
    const reading = store.get(number) as IDBRequest<MaybeShare>;
    reading.onsuccess = () => {
      const stored = reading.result;
      if (stored !== undefined && stored.item === item) {
        store.put({ ...stored, ...change });
      }
    };
    return reading;
  });
}

export async function removeShare(number: number): Promise<void> {
  await run('readwrite', (store) => store.delete(number));
}
