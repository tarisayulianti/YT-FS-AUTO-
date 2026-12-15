import assert from 'node:assert/strict';
import test from 'node:test';
import type { StoredMediaAsset } from './assetManager';
import {
  deleteServerAsset,
  downloadServerAsset,
  fetchServerAssetMeta,
  listServerAssets,
  syncLocalAssetsToServer,
  uploadAssetToServer,
} from './assetServerSync';

const PNG = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 1, 2, 3]);

function asset(id: string, over: Partial<StoredMediaAsset> = {}): StoredMediaAsset {
  return {
    id,
    projectId: 'proj 1',
    kind: 'image',
    name: 'foto aktor.png',
    mimeType: 'image/png',
    sizeBytes: PNG.length,
    blob: new Blob([PNG], { type: 'image/png' }),
    createdAt: '2026-12-15T10:00:00.000Z',
    ...over,
  };
}

interface Call {
  method: string;
  url: string;
  headers: Record<string, string>;
  body?: ArrayBuffer;
}

function installFetch(
  handler: (c: Call) => Response | Promise<Response>,
  token = ''
) {
  const calls: Call[] = [];
  const g = globalThis as unknown as Record<string, unknown>;
  const prevFetch = g.fetch;
  const prevLs = g.localStorage;
  g.localStorage = {
    getItem: (k: string) => (k === 'fs.apiToken' && token ? token : null),
    setItem: () => {},
    removeItem: () => {},
  };
  g.fetch = async (url: string, init: { method?: string; headers?: Record<string, string>; body?: Blob } = {}) => {
    const call: Call = {
      method: init.method ?? 'GET',
      url,
      headers: init.headers ?? {},
      body: init.body ? await init.body.arrayBuffer() : undefined,
    };
    calls.push(call);
    return handler(call);
  };
  return {
    calls,
    restore: () => {
      g.fetch = prevFetch;
      g.localStorage = prevLs;
    },
  };
}

const ok = (data: unknown = {}) =>
  new Response(JSON.stringify(data), { status: 200, headers: { 'Content-Type': 'application/json' } });

test('upload: PUT mentah ke /api/storage/assets/<id> dengan metadata di query dan token', async () => {
  const f = installFetch(() => ok(), 'token-rahasia-1234567890');
  try {
    await uploadAssetToServer(asset('asset_1', { clipId: 'clip-9' }));
    const c = f.calls[0];
    assert.equal(c.method, 'PUT');
    const u = new URL(c.url, 'http://x');
    assert.equal(u.pathname, '/api/storage/assets/asset_1');
    assert.equal(u.searchParams.get('projectId'), 'proj 1');
    assert.equal(u.searchParams.get('clipId'), 'clip-9');
    assert.equal(u.searchParams.get('kind'), 'image');
    assert.equal(u.searchParams.get('name'), 'foto aktor.png');
    assert.equal(u.searchParams.get('mimeType'), 'image/png');
    assert.equal(c.headers.Authorization, 'Bearer token-rahasia-1234567890');
    assert.equal(c.headers['Content-Type'], 'application/octet-stream');
    assert.deepEqual([...new Uint8Array(c.body as ArrayBuffer)], [...PNG]);
  } finally {
    f.restore();
  }
});

test('upload: respons gagal dilempar sebagai error', async () => {
  const f = installFetch(() => new Response('{}', { status: 413 }));
  try {
    await assert.rejects(() => uploadAssetToServer(asset('asset_1')), /413/);
  } finally {
    f.restore();
  }
});

test('unduh: blob dan metadata dipulihkan utuh dari server', async () => {
  const f = installFetch(
    () => new Response(PNG, { status: 200, headers: { 'Content-Type': 'image/png' } })
  );
  try {
    const got = await downloadServerAsset({
      id: 'asset_1',
      projectId: 'proj 1',
      kind: 'image',
      name: 'foto aktor.png',
      mimeType: 'image/png',
      sizeBytes: PNG.length,
      createdAt: '2026-12-15T10:00:00.000Z',
    });
    assert.equal(got.id, 'asset_1');
    assert.equal(got.blob.type, 'image/png');
    assert.deepEqual([...new Uint8Array(await got.blob.arrayBuffer())], [...PNG]);
  } finally {
    f.restore();
  }
});

test('daftar dan hapus memakai rute yang benar', async () => {
  const f = installFetch((c) =>
    c.method === 'GET' ? ok({ assets: [{ id: 'asset_1' }] }) : ok({ ok: true })
  );
  try {
    const list = await listServerAssets('proj 1');
    assert.equal(list[0].id, 'asset_1');
    assert.equal(f.calls[0].url, '/api/storage/assets?projectId=proj%201');
    await deleteServerAsset('asset_1');
    assert.equal(f.calls[1].method, 'DELETE');
    assert.equal(f.calls[1].url, '/api/storage/assets/asset_1');
  } finally {
    f.restore();
  }
});

test('migrasi IndexedDB: hanya aset yang belum ada di server diunggah; satu gagal tidak menghentikan lainnya', async () => {
  const f = installFetch((c) => {
    if (c.method === 'GET') return ok({ assets: [{ id: 'asset_sudah' }] });
    if (c.url.includes('asset_gagal')) return new Response('{}', { status: 500 });
    return ok();
  });
  try {
    const r = await syncLocalAssetsToServer([
      asset('asset_sudah'),
      asset('asset_gagal'),
      asset('asset_baru'),
    ]);
    assert.equal(r.skipped, 1);
    assert.equal(r.uploaded, 1);
    assert.deepEqual(r.failed, ['asset_gagal']);
    const puts = f.calls.filter((c) => c.method === 'PUT').map((c) => new URL(c.url, 'http://x').pathname);
    assert.deepEqual(puts, ['/api/storage/assets/asset_gagal', '/api/storage/assets/asset_baru']);
  } finally {
    f.restore();
  }
});

test('meta satu aset: ada → objek, 404 → null', async () => {
  const f = installFetch((c) =>
    c.url.endsWith('/asset_1/meta')
      ? ok({ meta: { id: 'asset_1', projectId: 'p', kind: 'image', name: 'a', mimeType: 'image/png', sizeBytes: 1, createdAt: 't' } })
      : new Response('{}', { status: 404 })
  );
  try {
    assert.equal((await fetchServerAssetMeta('asset_1'))?.projectId, 'p');
    assert.equal(await fetchServerAssetMeta('nope'), null);
    assert.equal(f.calls[0].url, '/api/storage/assets/asset_1/meta');
  } finally {
    f.restore();
  }
});
