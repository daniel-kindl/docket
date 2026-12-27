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

export async function changeShare(share: Share): Promise<void> {
  await run('readwrite', (store) => store.put(share));
}

export async function removeShare(number: number): Promise<void> {
  await run('readwrite', (store) => store.delete(number));
}
