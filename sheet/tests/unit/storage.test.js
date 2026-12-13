import { test } from 'node:test';
import assert from 'node:assert/strict';

// Minimal stand-ins for IndexedDB and localStorage, enough for ui/storage.js.
function fakeIndexedDB() {
  const data = new Map();
  const ctl = { data, failWrites: false };
  ctl.api = {
    open() {
      const req = {};
      setTimeout(() => {
        req.result = {
          createObjectStore() {},
          transaction() {
            const pending = new Map();
            const tx = {
              objectStore: () => ({
                get: k => ({ result: data.get(k) }),
                put: (v, k) => { if (ctl.failWrites) tx.failed = true; else pending.set(k, structuredClone(v)); return {}; }
              })
            };
            setTimeout(() => {
              if (tx.failed) { tx.error = new Error('QuotaExceededError'); tx.onabort?.(); return; }
              for (const [k, v] of pending) data.set(k, v);
              tx.oncomplete?.();
            });
            return tx;
          }
        };
        req.onupgradeneeded?.();
        req.onsuccess?.();
      });
      return req;
    }
  };
  return ctl;
}

function fakeLocalStorage() {
  const m = new Map();
  return { m, getItem: k => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: k => m.delete(k) };
}

async function setup() {
  const idb = fakeIndexedDB();
  globalThis.indexedDB = idb.api;
  globalThis.localStorage = fakeLocalStorage();
  let t = 1000;
  const realNow = Date.now;
  Date.now = () => ++t;
  const { createStorage } = await import(`../../js/ui/storage.js?${Math.random()}`);
  return { idb, storage: createStorage(), restore: () => { Date.now = realNow; } };
}

test('autosave: a save that had to fall back to localStorage wins over the older IndexedDB copy', async () => {
  const { idb, storage, restore } = await setup();
  try {
    assert.equal(await storage.save({ v: 1 }), true);
    idb.failWrites = true; // e.g. storage quota full
    assert.equal(await storage.save({ v: 2 }), true);
    assert.deepEqual(await storage.load(), { v: 2 });
    idb.failWrites = false;
    assert.equal(await storage.save({ v: 3 }), true);
    assert.deepEqual(await storage.load(), { v: 3 });
    assert.equal(localStorage.getItem('gesuan.current'), null, 'the fallback copy is dropped once IndexedDB works again');
  } finally { restore(); }
});

test('autosave: a document saved by an older version (no save time) still loads', async () => {
  const { idb, storage, restore } = await setup();
  try {
    idb.data.set('current', { v: 'old' });
    assert.deepEqual(await storage.load(), { v: 'old' });
  } finally { restore(); }
});
