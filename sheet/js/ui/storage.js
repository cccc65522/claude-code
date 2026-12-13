// Autosave to IndexedDB (falls back to localStorage). Everything stays on this device.

const DB_NAME = 'gesuan';
const STORE = 'kv';
const KEY = 'current';
const LS_KEY = 'gesuan.current';

function openDB() {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') { reject(new Error('no indexedDB')); return; }
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

// Each copy is stored with the time it was saved. If IndexedDB fails (full, or blocked) the
// document goes to localStorage; on load the newer of the two copies wins, so a fallback save is
// never shadowed by an older IndexedDB copy.
const AT_KEY = 'savedAt';
const LS_AT = 'gesuan.savedAt';

function request(db, mode, fn) {
  return new Promise((resolve, reject) => {
    const t = db.transaction(STORE, mode);
    const out = fn(t.objectStore(STORE));
    t.oncomplete = () => resolve(Array.isArray(out) ? out.map(r => r.result) : out?.result);
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error);
  });
}

export function createStorage() {
  let dbPromise = null;
  const db = () => (dbPromise ??= openDB());

  const fromIDB = async () => {
    try {
      const [doc, at] = await request(await db(), 'readonly', s => [s.get(KEY), s.get(AT_KEY)]);
      return doc ? { doc, at: Number(at) || 0 } : null;
    } catch { return null; }
  };
  const fromLS = () => {
    try {
      const raw = localStorage.getItem(LS_KEY);
      return raw ? { doc: JSON.parse(raw), at: Number(localStorage.getItem(LS_AT)) || 0 } : null;
    } catch { return null; }
  };

  return {
    async load() {
      const a = await fromIDB(), b = fromLS();
      // Both exist only when an IndexedDB save failed after the IndexedDB copy was written.
      if (a && b) return b.at >= a.at ? b.doc : a.doc;
      return (a || b)?.doc ?? null;
    },
    async save(doc) {
      const at = Date.now();
      try {
        await request(await db(), 'readwrite', s => [s.put(doc, KEY), s.put(at, AT_KEY)]);
        try { localStorage.removeItem(LS_KEY); localStorage.removeItem(LS_AT); } catch { /* not needed */ }
        return true;
      } catch {
        try {
          localStorage.setItem(LS_KEY, JSON.stringify(doc));
          localStorage.setItem(LS_AT, String(at));
          return true;
        } catch {
          return false;
        }
      }
    }
  };
}
