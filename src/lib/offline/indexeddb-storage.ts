import type { OutboxEntry, OutboxStorage } from './types';

/**
 * IndexedDB-backed outbox storage for the tablet PWA.
 *
 * Raw IndexedDB is used on purpose: the outbox is a handful of records with one
 * index, which does not justify a wrapper dependency. Every method opens the
 * database lazily and returns a promise.
 */

const DEFAULT_DB_NAME = 'cafe-ops-outbox';
const STORE = 'entries';

export interface IndexedDbOutboxOptions {
  dbName?: string;
  indexedDB?: IDBFactory;
}

export function createIndexedDbOutboxStorage(options: IndexedDbOutboxOptions = {}): OutboxStorage {
  const dbName = options.dbName ?? DEFAULT_DB_NAME;
  const factory = options.indexedDB ?? globalThis.indexedDB;

  if (!factory) {
    throw new Error('IndexedDB is not available in this environment');
  }

  let dbPromise: Promise<IDBDatabase> | null = null;

  function open(): Promise<IDBDatabase> {
    if (dbPromise) return dbPromise;
    dbPromise = new Promise<IDBDatabase>((resolve, reject) => {
      const request = factory.open(dbName, 1);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(STORE)) {
          const store = db.createObjectStore(STORE, { keyPath: 'id' });
          store.createIndex('status', 'status');
          store.createIndex('nextAttemptAt', 'nextAttemptAt');
        }
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error ?? new Error('Failed to open IndexedDB'));
    });
    return dbPromise;
  }

  async function withStore<T>(
    mode: IDBTransactionMode,
    run: (store: IDBObjectStore) => IDBRequest<T>,
  ): Promise<T> {
    const db = await open();
    return new Promise<T>((resolve, reject) => {
      const tx = db.transaction(STORE, mode);
      const request = run(tx.objectStore(STORE));
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error ?? new Error('IndexedDB request failed'));
      tx.onabort = () => reject(tx.error ?? new Error('IndexedDB transaction aborted'));
    });
  }

  return {
    async put(entry) {
      await withStore('readwrite', (store) => store.put(entry) as IDBRequest<IDBValidKey>);
    },
    async get(id) {
      return (await withStore<OutboxEntry | undefined>('readonly', (store) => store.get(id))) ?? undefined;
    },
    async listAll() {
      return withStore<OutboxEntry[]>('readonly', (store) => store.getAll());
    },
    async listReady(now, limit) {
      const all = await withStore<OutboxEntry[]>('readonly', (store) => store.getAll());
      return all
        .filter(
          (entry) =>
            (entry.status === 'pending' || entry.status === 'sending') && entry.nextAttemptAt <= now,
        )
        .sort((a, b) => a.nextAttemptAt - b.nextAttemptAt)
        .slice(0, limit);
    },
    async update(id, patch) {
      const existing = await withStore<OutboxEntry | undefined>('readonly', (store) => store.get(id));
      if (!existing) return;
      await withStore('readwrite', (store) =>
        store.put({ ...existing, ...patch, id }) as IDBRequest<IDBValidKey>,
      );
    },
    async delete(id) {
      await withStore('readwrite', (store) => store.delete(id) as IDBRequest<undefined>);
    },
  };
}

/** In-memory storage with the same semantics: used by tests and SSR guards. */
export function createMemoryOutboxStorage(seed: OutboxEntry[] = []): OutboxStorage {
  const map = new Map<string, OutboxEntry>(seed.map((entry) => [entry.id, entry]));
  return {
    async put(entry) {
      map.set(entry.id, entry);
    },
    async get(id) {
      return map.get(id);
    },
    async listAll() {
      return [...map.values()];
    },
    async listReady(now, limit) {
      return [...map.values()]
        .filter(
          (entry) =>
            (entry.status === 'pending' || entry.status === 'sending') && entry.nextAttemptAt <= now,
        )
        .sort((a, b) => a.nextAttemptAt - b.nextAttemptAt)
        .slice(0, limit);
    },
    async update(id, patch) {
      const existing = map.get(id);
      if (!existing) return;
      map.set(id, { ...existing, ...patch, id });
    },
    async delete(id) {
      map.delete(id);
    },
  };
}
