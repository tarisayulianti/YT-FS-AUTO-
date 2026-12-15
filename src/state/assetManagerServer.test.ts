import assert from 'node:assert/strict';
import test from 'node:test';
import {
  clearAllAssets,
  deleteAsset,
  getAsset,
  listAssetsForProject,
  saveAsset,
} from './assetManager';
import { setServerStorageReady } from './serverStorageState';

/** IndexedDB tiruan minimal (put/get/delete/clear/getAll/index.getAll). */
function createMockIdb() {
  const storeData = new Map<string, Record<string, unknown>>();
  const later = (fn: () => void) => setTimeout(fn, 0);
  const makeReq = (run: () => unknown) => {
    const req: Record<string, unknown> = { result: undefined, error: null, onsuccess: null, onerror: null };
    later(() => {
      req.result = run();
      (req.onsuccess as ((ev: Event) => void) | null)?.(new Event('success'));
    });
    return req;
  };
  const dbObj = {
    objectStoreNames: { contains: () => true },
    createObjectStore: () => ({ createIndex: () => {} }),
    close: () => {},
    transaction: () => {
      const tx: Record<string, unknown> = { oncomplete: null, onerror: null, onabort: null };
      const done = () => later(() => (tx.oncomplete as ((ev: Event) => void) | null)?.(new Event('complete')));
      tx.objectStore = () => ({
        put: (r: Record<string, unknown>) => {
          storeData.set(String(r.id), r);
          done();
        },
        get: (id: string) => makeReq(() => storeData.get(id)),
        delete: (id: string) => {
          storeData.delete(id);
          done();
        },
        clear: () => {
          storeData.clear();
          done();
        },
        getAll: () => makeReq(() => Array.from(storeData.values())),
        index: () => ({
          getAll: (projectId: string) =>
            makeReq(() => Array.from(storeData.values()).filter((r) => r.projectId === projectId)),
        }),
      });
      return tx;
    },
  };
  return {
    storeData,
    factory: {
      open: () => {
        const req: Record<string, unknown> = { result: dbObj, error: null, onsuccess: null, onerror: null, onupgradeneeded: null };
        later(() => (req.onsuccess as ((ev: Event) => void) | null)?.(new Event('success')));
        return req;
      },
    } as unknown as IDBFactory,
  };
}

const PNG = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 9, 9]);
const META = {
  id: 'asset_dari-server',
  projectId: 'p1',
  kind: 'image',
  name: 'a.png',
  mimeType: 'image/png',
  sizeBytes: PNG.length,
  createdAt: '2026-12-01T00:00:00.000Z',
};

interface Call {
  method: string;
  url: string;
}

function installServer(opts: { failDelete?: boolean } = {}) {
  const calls: Call[] = [];
  const g = globalThis as unknown as Record<string, unknown>;
  const prevFetch = g.fetch;
  const prevLs = g.localStorage;
  g.localStorage = { getItem: () => null, setItem: () => {}, removeItem: () => {} };
  const json = (data: unknown, status = 200) =>
    new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } });
  g.fetch = async (url: string, init: { method?: string } = {}) => {
    const method = init.method ?? 'GET';
    calls.push({ method, url });
    if (method === 'DELETE') return opts.failDelete ? json({}, 500) : json({ ok: true });
    if (method === 'PUT') return json({ ok: true });
    if (url.endsWith('/meta')) return json({ meta: META });
    if (url.startsWith('/api/storage/assets?')) return json({ assets: [META] });
    if (url === '/api/storage/assets') return json({ assets: [META] });
    return new Response(PNG, { status: 200, headers: { 'Content-Type': 'image/png' } });
  };
  return {
    calls,
    restore: () => {
      g.fetch = prevFetch;
      g.localStorage = prevLs;
      setServerStorageReady(false);
    },
  };
}

test('getAsset: cache browser kosong + server siap → diunduh dari server lalu disimpan ke cache', async () => {
  const idb = createMockIdb();
  const srv = installServer();
  setServerStorageReady(true);
  try {
    const got = await getAsset('asset_dari-server', idb.factory);
    assert.ok(got);
    assert.deepEqual([...new Uint8Array(await got.blob.arrayBuffer())], [...PNG]);
    assert.ok(idb.storeData.has('asset_dari-server'), 'tersimpan di IndexedDB');
    const before = srv.calls.length;
    await getAsset('asset_dari-server', idb.factory);
    assert.equal(srv.calls.length, before, 'panggilan kedua dilayani cache lokal');
  } finally {
    srv.restore();
  }
});

test('getAsset: server tidak siap → null tanpa menyentuh jaringan', async () => {
  const idb = createMockIdb();
  const srv = installServer();
  setServerStorageReady(false);
  try {
    assert.equal(await getAsset('asset_dari-server', idb.factory), null);
    assert.equal(srv.calls.length, 0);
  } finally {
    srv.restore();
  }
});

test('listAssetsForProject: aset yang hanya ada di server ikut muncul', async () => {
  const idb = createMockIdb();
  const srv = installServer();
  setServerStorageReady(true);
  try {
    const rows = await listAssetsForProject('p1', idb.factory);
    assert.deepEqual(rows.map((r) => r.id), ['asset_dari-server']);
  } finally {
    srv.restore();
  }
});

test('saveAsset: mengunggah ke server hanya bila server siap', async () => {
  const idb = createMockIdb();
  const srv = installServer();
  try {
    setServerStorageReady(false);
    await saveAsset({ projectId: 'p1', file: new Blob([PNG], { type: 'image/png' }), name: 'a.png' }, idb.factory);
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(srv.calls.filter((c) => c.method === 'PUT').length, 0);

    setServerStorageReady(true);
    await saveAsset({ projectId: 'p1', file: new Blob([PNG], { type: 'image/png' }), name: 'b.png' }, idb.factory);
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(srv.calls.filter((c) => c.method === 'PUT').length, 1);
  } finally {
    srv.restore();
  }
});

test('deleteAsset dan clearAllAssets ikut menghapus di server; kegagalan clearAll dilaporkan', async () => {
  const idb = createMockIdb();
  idb.storeData.set('asset_x', { id: 'asset_x', projectId: 'p1', createdAt: 't' });
  let srv = installServer();
  setServerStorageReady(true);
  try {
    await deleteAsset('asset_x', idb.factory);
    assert.ok(srv.calls.some((c) => c.method === 'DELETE' && c.url.endsWith('/asset_x')));
    assert.equal(idb.storeData.size, 0);
    await clearAllAssets(idb.factory);
    assert.ok(srv.calls.some((c) => c.method === 'DELETE' && c.url.endsWith('/asset_dari-server')));
  } finally {
    srv.restore();
  }
  srv = installServer({ failDelete: true });
  setServerStorageReady(true);
  try {
    await assert.rejects(() => clearAllAssets(idb.factory), /gagal dihapus dari server/);
  } finally {
    srv.restore();
  }
});
