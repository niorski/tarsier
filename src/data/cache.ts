interface CacheRecord<T> {
  key: string;
  value: T;
  expiresAt: number;
}

const DB_NAME = 'tarsier-cache-v1';
const STORE_NAME = 'weather-grids';
const MAX_L1_ENTRIES = 32;

export class TwoTierCache<T> {
  private l1 = new Map<string, CacheRecord<T>>();
  private dbPromise: Promise<IDBDatabase | null> | null = null;

  private getDb(): Promise<IDBDatabase | null> {
    if (typeof indexedDB === 'undefined') return Promise.resolve(null);
    if (!this.dbPromise) {
      this.dbPromise = new Promise((resolve) => {
        try {
          const req = indexedDB.open(DB_NAME, 1);
          req.onupgradeneeded = () => {
            const db = req.result;
            if (!db.objectStoreNames.contains(STORE_NAME)) {
              db.createObjectStore(STORE_NAME, { keyPath: 'key' });
            }
          };
          req.onsuccess = () => resolve(req.result);
          req.onerror = () => resolve(null);
        } catch {
          resolve(null);
        }
      });
    }
    return this.dbPromise;
  }

  async get(key: string): Promise<T | null> {
    const now = Date.now();
    const l1Hit = this.l1.get(key);
    if (l1Hit) {
      if (l1Hit.expiresAt > now) {
        // Refresh LRU order
        this.l1.delete(key);
        this.l1.set(key, l1Hit);
        return l1Hit.value;
      }
      this.l1.delete(key);
    }

    const db = await this.getDb();
    if (!db) return null;

    return new Promise((resolve) => {
      try {
        const tx = db.transaction(STORE_NAME, 'readonly');
        const store = tx.objectStore(STORE_NAME);
        const req = store.get(key);
        req.onsuccess = () => {
          const rec = req.result as CacheRecord<T> | undefined;
          if (rec && rec.expiresAt > now) {
            this.putL1(key, rec);
            resolve(rec.value);
          } else {
            resolve(null);
          }
        };
        req.onerror = () => resolve(null);
      } catch {
        resolve(null);
      }
    });
  }

  async set(key: string, value: T, ttlMs: number): Promise<void> {
    const rec: CacheRecord<T> = {
      key,
      value,
      expiresAt: Date.now() + ttlMs,
    };
    this.putL1(key, rec);

    const db = await this.getDb();
    if (!db) return;

    await new Promise<void>((resolve) => {
      try {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        const store = tx.objectStore(STORE_NAME);
        store.put(rec);
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
      } catch {
        resolve();
      }
    });
  }

  private putL1(key: string, rec: CacheRecord<T>): void {
    if (this.l1.has(key)) {
      this.l1.delete(key);
    } else if (this.l1.size >= MAX_L1_ENTRIES) {
      const oldestKey = this.l1.keys().next().value;
      if (oldestKey !== undefined) {
        this.l1.delete(oldestKey);
      }
    }
    this.l1.set(key, rec);
  }
}
