// Per-browser settings in IndexedDB: the user's own api_id/api_hash (entered
// by the user, never in code, never sent anywhere but Telegram) and the
// remembered index message id. The MTProto session itself lives in mtcute's
// own IndexedDB storage (see worker.ts, SESSION_DB_NAME).

const DB_NAME = 'televault-web';
const STORE = 'settings';

export interface ApiCredentials {
  apiId: number;
  apiHash: string;
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('indexedDB.open failed'));
  });
}

async function withStore<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await openDb();
  try {
    return await new Promise<T>((resolve, reject) => {
      const tx = db.transaction(STORE, mode);
      const req = fn(tx.objectStore(STORE));
      tx.oncomplete = () => resolve(req.result);
      tx.onerror = () => reject(tx.error ?? new Error('IndexedDB transaction failed'));
      tx.onabort = () => reject(tx.error ?? new Error('IndexedDB transaction aborted'));
    });
  } finally {
    db.close();
  }
}

const get = <T>(key: string) => withStore<T | undefined>('readonly', (s) => s.get(key) as IDBRequest<T | undefined>);
const put = (key: string, value: unknown) => withStore('readwrite', (s) => s.put(value, key));
const del = (key: string) => withStore('readwrite', (s) => s.delete(key));

/** Validates user input; returns null when it is not a plausible api_id/api_hash pair. */
export function parseApiCredentials(apiId: string, apiHash: string): ApiCredentials | null {
  const id = Number(apiId.trim());
  const hash = apiHash.trim().toLowerCase();
  if (!Number.isInteger(id) || id <= 0 || id > 2 ** 31 - 1) return null;
  if (!/^[0-9a-f]{32}$/.test(hash)) return null;
  return { apiId: id, apiHash: hash };
}

export const loadApiCredentials = () => get<ApiCredentials>('api_credentials');
export const saveApiCredentials = (c: ApiCredentials) => put('api_credentials', c);
export const loadPersistedIndexId = () => get<number>('index_message_id');
export const savePersistedIndexId = (id: number) => put('index_message_id', id);
export const clearPersistedIndexId = () => del('index_message_id');

/** Removes this app's settings database (used by "log out this browser"). */
export function deleteSettingsDb(): Promise<void> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.deleteDatabase(DB_NAME);
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error ?? new Error('deleteDatabase failed'));
    req.onblocked = () => resolve();
  });
}
