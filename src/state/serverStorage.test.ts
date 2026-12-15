import assert from 'node:assert/strict';
import test from 'node:test';
import {
  REPLACED_LOCAL_PREFIX,
  decideKvSync,
  flushServerStorage,
  purgeReplacedLocal,
  startServerStorage,
} from './serverStorage';
import { isServerStorageReady, setServerStorageReady } from './serverStorageState';

class FakeStorage {
  readonly map = new Map<string, string>();
  getItem(k: string): string | null {
    return this.map.has(k) ? (this.map.get(k) as string) : null;
  }
  setItem(k: string, v: string): void {
    this.map.set(k, String(v));
  }
  removeItem(k: string): void {
    this.map.delete(k);
  }
}

interface Call {
  method: string;
  url: string;
  body?: unknown;
}

/** Server palsu in-memory di balik fetch global. */
function installFakeServer(initial: Record<string, string> = {}, opts: { down?: boolean } = {}) {
  const kv = new Map(Object.entries(initial));
  const calls: Call[] = [];
  let failPuts = 0;
  const g = globalThis as unknown as Record<string, unknown>;
  const prevFetch = g.fetch;
  g.fetch = async (url: string, init: { method?: string; body?: string } = {}) => {
    const method = init.method ?? 'GET';
    const body = init.body ? JSON.parse(init.body) : undefined;
    calls.push({ method, url, body });
    if (opts.down) throw new TypeError('fetch failed');
    const json = (status: number, data: unknown) =>
      ({
        ok: status < 400,
        status,
        text: async () => JSON.stringify(data),
      }) as unknown as Response;
    if (url === '/api/storage/kv' && method === 'GET') {
      const entries: Record<string, unknown> = {};
      for (const [k, v] of kv) entries[k] = { exists: true, value: v, updatedAt: 't' };
      return json(200, { keys: [], entries });
    }
    const m = /^\/api\/storage\/kv\/(.+)$/.exec(url);
    if (m && method === 'PUT') {
      if (failPuts > 0) {
        failPuts -= 1;
        return json(500, { error: { code: 'provider_error', message: 'gagal' } });
      }
      kv.set(decodeURIComponent(m[1]), body.value);
      return json(200, { ok: true });
    }
    if (m && method === 'DELETE') {
      kv.delete(decodeURIComponent(m[1]));
      return json(200, { ok: true });
    }
    return json(404, { error: { code: 'invalid_request', message: 'x' } });
  };
  return {
    kv,
    calls,
    failNextPuts: (n: number) => {
      failPuts = n;
    },
    restore: () => {
      g.fetch = prevFetch;
    },
  };
}

function makeEnv() {
  const storage = new FakeStorage();
  return { storage, proto: FakeStorage.prototype };
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

test('decideKvSync: server menang bila ada; unggah lokal bila server kosong', () => {
  assert.equal(decideKvSync('S', 'L'), 'use-server');
  assert.equal(decideKvSync('S', null), 'use-server');
  assert.equal(decideKvSync('S', 'S'), 'keep');
  assert.equal(decideKvSync(null, 'L'), 'upload-local');
  assert.equal(decideKvSync(null, null), 'keep');
  assert.equal(decideKvSync(null, ''), 'keep');
});

test('hidrasi: server menang, lokal berbeda disimpan sebagai cadangan, kunci lain tak tersentuh', async () => {
  const srv = installFakeServer({ faceless_studio_state_v1: '{"dari":"server"}' });
  const { storage, proto } = makeEnv();
  storage.setItem('faceless_studio_state_v1', '{"dari":"lokal"}');
  storage.setItem('fs.apiToken', 'rahasia-token-1234');
  try {
    const r = await startServerStorage({ storage, proto, debounceMs: 5 });
    assert.equal(r.status, 'ok');
    assert.equal(storage.getItem('faceless_studio_state_v1'), '{"dari":"server"}');
    assert.equal(
      storage.getItem(`${REPLACED_LOCAL_PREFIX}faceless_studio_state_v1`),
      '{"dari":"lokal"}'
    );
    assert.equal(storage.getItem('fs.apiToken'), 'rahasia-token-1234');
    assert.ok(srv.calls.every((c) => c.method !== 'PUT'), 'hidrasi tidak boleh menulis balik');
    r.dispose();
  } finally {
    srv.restore();
  }
});

test('migrasi: server kosong + data browser lama → diunggah sekali', async () => {
  const srv = installFakeServer({});
  const { storage, proto } = makeEnv();
  storage.setItem('faceless_studio_actors_v1', '{"actors":["Rina"]}');
  storage.setItem('faceless-studio-calendar-overrides', '{"a":1}');
  storage.setItem('fs.apiToken', 'rahasia-token-1234');
  try {
    const r = await startServerStorage({ storage, proto, debounceMs: 5 });
    assert.equal(r.status, 'ok');
    assert.deepEqual([...r.uploaded].sort(), [
      'faceless-studio-calendar-overrides',
      'faceless_studio_actors_v1',
    ]);
    assert.equal(srv.kv.get('faceless_studio_actors_v1'), '{"actors":["Rina"]}');
    assert.ok(!srv.kv.has('fs.apiToken'), 'token API browser tidak boleh ke server');
    r.dispose();
  } finally {
    srv.restore();
  }
});

test('cermin: setiap setItem kunci terdaftar disimpan ke server (debounce, nilai terakhir)', async () => {
  const srv = installFakeServer({});
  const { storage, proto } = makeEnv();
  try {
    const r = await startServerStorage({ storage, proto, debounceMs: 10 });
    storage.setItem('faceless_studio_state_v1', '{"n":1}');
    storage.setItem('faceless_studio_state_v1', '{"n":2}');
    storage.setItem('faceless_studio_state_v1', '{"n":3}');
    storage.setItem('fs.apiToken', 'jangan-ke-server');
    await sleep(60);
    const puts = srv.calls.filter((c) => c.method === 'PUT');
    assert.equal(puts.length, 1);
    assert.equal(srv.kv.get('faceless_studio_state_v1'), '{"n":3}');
    assert.ok(!srv.kv.has('fs.apiToken'));
    storage.removeItem('faceless_studio_state_v1');
    await sleep(60);
    assert.equal(srv.kv.has('faceless_studio_state_v1'), false);
    r.dispose();
    storage.setItem('faceless_studio_state_v1', '{"n":9}');
    await sleep(40);
    assert.equal(srv.kv.has('faceless_studio_state_v1'), false, 'setelah dispose tidak mencermin');
  } finally {
    srv.restore();
  }
});

test('cermin: gagal simpan diulang pada flush berikutnya, tidak hilang', async () => {
  const srv = installFakeServer({});
  const { storage, proto } = makeEnv();
  try {
    const r = await startServerStorage({ storage, proto, debounceMs: 5 });
    srv.failNextPuts(1);
    storage.setItem('faceless_studio_actors_v1', '{"x":1}');
    await sleep(40);
    assert.equal(srv.kv.has('faceless_studio_actors_v1'), false);
    assert.equal(r.pendingKeys().includes('faceless_studio_actors_v1'), true);
    await r.flush();
    assert.equal(srv.kv.get('faceless_studio_actors_v1'), '{"x":1}');
    assert.deepEqual(r.pendingKeys(), []);
    r.dispose();
  } finally {
    srv.restore();
  }
});

test('server tidak terjangkau: status offline, lokal utuh, tidak ada penulisan menimpa server', async () => {
  const srv = installFakeServer({}, { down: true });
  const { storage, proto } = makeEnv();
  storage.setItem('faceless_studio_state_v1', '{"lokal":true}');
  try {
    const r = await startServerStorage({ storage, proto, debounceMs: 5 });
    assert.equal(r.status, 'offline');
    assert.equal(storage.getItem('faceless_studio_state_v1'), '{"lokal":true}');
    assert.equal(isServerStorageReady(), false);
    storage.setItem('faceless_studio_state_v1', '{"lokal":2}');
    await sleep(30);
    assert.ok(srv.calls.every((c) => c.method !== 'PUT'));
    r.dispose();
  } finally {
    srv.restore();
  }
});

test('status siap diset hanya setelah hidrasi sukses', async () => {
  setServerStorageReady(false);
  const srv = installFakeServer({});
  const { storage, proto } = makeEnv();
  try {
    const r = await startServerStorage({ storage, proto, debounceMs: 5 });
    assert.equal(isServerStorageReady(), true);
    r.dispose();
    assert.equal(isServerStorageReady(), false);
  } finally {
    srv.restore();
  }
});

test('flushServerStorage: menyimpan perubahan tertunda sekarang juga (dipakai sebelum hapus data / tutup tab)', async () => {
  const srv = installFakeServer({});
  const { storage, proto } = makeEnv();
  try {
    const r = await startServerStorage({ storage, proto, debounceMs: 60_000 });
    storage.setItem('faceless_studio_state_v1', '{"cepat":1}');
    assert.equal(srv.kv.has('faceless_studio_state_v1'), false);
    assert.deepEqual(await flushServerStorage(), []);
    assert.equal(srv.kv.get('faceless_studio_state_v1'), '{"cepat":1}');
    srv.failNextPuts(1);
    storage.setItem('faceless_studio_state_v1', '{"cepat":2}');
    assert.deepEqual(await flushServerStorage(), ['faceless_studio_state_v1'], 'gagal disimpan dilaporkan');
    r.dispose();
    assert.deepEqual(await flushServerStorage(), []); // tanpa sesi aktif: tidak error
  } finally {
    srv.restore();
  }
});

test('purgeReplacedLocal: membuang semua cadangan data lokal lama', () => {
  const { storage } = makeEnv();
  storage.setItem(`${REPLACED_LOCAL_PREFIX}faceless_studio_state_v1`, 'x');
  storage.setItem(`${REPLACED_LOCAL_PREFIX}faceless_studio_actors_v1`, 'y');
  storage.setItem('fs.apiToken', 'tetap');
  purgeReplacedLocal(storage);
  assert.equal(storage.getItem(`${REPLACED_LOCAL_PREFIX}faceless_studio_state_v1`), null);
  assert.equal(storage.getItem(`${REPLACED_LOCAL_PREFIX}faceless_studio_actors_v1`), null);
  assert.equal(storage.getItem('fs.apiToken'), 'tetap');
});
