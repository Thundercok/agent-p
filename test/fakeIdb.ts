// In-memory IndexedDB stand-in: enough of the API for pdfStorage (put/get/getAll/delete/count,
// keyPath stores, multi-store transactions that complete after their last request).
export function installMemoryIndexedDb() {
  const stores = new Map<string, Map<unknown, unknown>>();
  const keyPaths = new Map<string, string | undefined>();

  const db = {
    objectStoreNames: { contains: (n: string) => stores.has(n) },
    createObjectStore(name: string, opts?: { keyPath?: string }) {
      stores.set(name, new Map());
      keyPaths.set(name, opts?.keyPath);
    },
    transaction(_names: string | string[]) {
      const tx: Record<string, any> = { error: null };
      let outstanding = 0;
      let done = false;
      const settle = () => {
        setTimeout(() => {
          if (outstanding === 0 && !done) {
            done = true;
            tx.oncomplete?.();
          }
        }, 0);
      };
      const request = (op: () => unknown) => {
        const req: Record<string, any> = {};
        outstanding++;
        setTimeout(() => {
          req.result = op();
          req.onsuccess?.();
          outstanding--;
          if (outstanding === 0) settle();
        }, 0);
        return req;
      };
      tx.objectStore = (name: string) => {
        const map = stores.get(name)!;
        const kp = keyPaths.get(name);
        return {
          put: (value: any, key?: unknown) => request(() => void map.set(kp ? value[kp] : key, value)),
          get: (key: unknown) => request(() => map.get(key)),
          getAll: () => request(() => [...map.values()]),
          delete: (key: unknown) => request(() => void map.delete(key)),
          count: (key?: unknown) => request(() => (key === undefined ? map.size : map.has(key) ? 1 : 0)),
        };
      };
      settle();
      return tx;
    },
  };

  (globalThis as Record<string, unknown>).indexedDB = {
    open() {
      const req: Record<string, any> = { result: db };
      setTimeout(() => {
        if (stores.size === 0) req.onupgradeneeded?.();
        req.onsuccess?.();
      }, 0);
      return req;
    },
  };
  return { stores };
}
