import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import type { AddressInfo } from 'node:net';
import { createApp } from '../server';
import { resetAuthStateForTests } from './auth';

const ENV_KEYS = [
  'DATA_DIR',
  'API_ACCESS_TOKEN',
  'ALLOWED_HOSTS',
  'ALLOWED_ORIGINS',
  'HOST',
  'RATE_LIMIT_PER_MIN',
  'NODE_ENV',
  'PROFILES_FILE',
  'PROVIDER_KEYS_FILE',
  'BACKUP_KEEP',
] as const;

const TOKEN = 'token-uji-panjang-1234567890';

interface Reply {
  status: number;
  headers: http.IncomingHttpHeaders;
  body: Buffer;
  json: () => any;
}

function call(
  port: number,
  method: string,
  url: string,
  opts: { body?: Buffer | string; headers?: Record<string, string>; token?: boolean } = {}
): Promise<Reply> {
  return new Promise((resolve, reject) => {
    const headers: Record<string, string> = { ...(opts.headers ?? {}) };
    if (opts.token !== false) headers.Authorization = `Bearer ${TOKEN}`;
    let payload: Buffer | undefined;
    if (typeof opts.body === 'string') {
      payload = Buffer.from(opts.body);
      headers['Content-Type'] ??= 'application/json';
    } else if (opts.body) {
      payload = opts.body;
      headers['Content-Type'] ??= 'application/octet-stream';
    }
    if (payload) headers['Content-Length'] = String(payload.length);
    const req = http.request(
      { host: '127.0.0.1', port, method, path: url, headers, agent: false },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => {
          const body = Buffer.concat(chunks);
          resolve({
            status: res.statusCode ?? 0,
            headers: res.headers,
            body,
            json: () => JSON.parse(body.toString('utf8')),
          });
        });
      }
    );
    req.on('error', reject);
    if (payload) req.write(payload);
    req.end();
  });
}

function setEnv(dir: string, extra: Record<string, string> = {}): () => void {
  const prev: Record<string, string | undefined> = {};
  for (const k of ENV_KEYS) {
    prev[k] = process.env[k];
    delete process.env[k];
  }
  process.env.DATA_DIR = dir;
  process.env.API_ACCESS_TOKEN = TOKEN;
  process.env.RATE_LIMIT_PER_MIN = '20';
  process.env.NODE_ENV = 'production';
  Object.assign(process.env, extra);
  resetAuthStateForTests();
  return () => {
    for (const k of ENV_KEYS) {
      if (prev[k] === undefined) delete process.env[k];
      else process.env[k] = prev[k];
    }
    resetAuthStateForTests();
  };
}

async function startServer(dir: string) {
  const distDir = path.join(dir, 'dist');
  fs.mkdirSync(distDir, { recursive: true });
  fs.writeFileSync(path.join(distDir, 'index.html'), '<html></html>');
  const app = await createApp({ distDir });
  const server = await new Promise<ReturnType<typeof app.listen>>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  return {
    port: (server.address() as AddressInfo).port,
    stop: async () => {
      server.closeAllConnections();
      await new Promise((r) => server.close(r));
    },
  };
}

async function withServer(
  fn: (port: number, dir: string) => Promise<void>,
  extra: Record<string, string> = {}
): Promise<void> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fs-storage-'));
  const restore = setEnv(dir, extra);
  const srv = await startServer(dir);
  try {
    await fn(srv.port, dir);
  } finally {
    await srv.stop();
    restore();
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGNgYGD4DwABBAEAHnOcQAAAAABJRU5ErkJggg==',
  'base64'
);

test('storage: tanpa token ditolak 401 (di belakang penjaga akses)', async () => {
  await withServer(async (port) => {
    const r = await call(port, 'GET', '/api/storage/kv', { token: false });
    assert.equal(r.status, 401);
    const w = await call(port, 'PUT', '/api/storage/kv/faceless_studio_state_v1', {
      token: false,
      body: JSON.stringify({ value: '{}' }),
    });
    assert.equal(w.status, 401);
  });
});

test('storage: PUT lalu GET kv, kunci asing ditolak, DELETE menghapus', async () => {
  await withServer(async (port) => {
    const put = await call(port, 'PUT', '/api/storage/kv/faceless_studio_state_v1', {
      body: JSON.stringify({ value: '{"history":[1,2,3]}' }),
    });
    assert.equal(put.status, 200);
    const all = await call(port, 'GET', '/api/storage/kv');
    assert.equal(all.status, 200);
    assert.equal(all.json().entries.faceless_studio_state_v1.value, '{"history":[1,2,3]}');

    const bad = await call(port, 'PUT', '/api/storage/kv/provider-keys', {
      body: JSON.stringify({ value: 'x' }),
    });
    assert.equal(bad.status, 400);
    const noValue = await call(port, 'PUT', '/api/storage/kv/faceless_studio_state_v1', {
      body: JSON.stringify({ nilai: 1 }),
    });
    assert.equal(noValue.status, 400);

    const del = await call(port, 'DELETE', '/api/storage/kv/faceless_studio_state_v1');
    assert.equal(del.status, 200);
    const after = await call(port, 'GET', '/api/storage/kv');
    assert.deepEqual(after.json().entries, {});
  });
});

test('storage: data tetap ada setelah server dimatikan lalu dinyalakan lagi', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fs-restart-'));
  const restore = setEnv(dir);
  try {
    const first = await startServer(dir);
    await call(first.port, 'PUT', '/api/storage/kv/faceless_studio_actors_v1', {
      body: JSON.stringify({ value: '{"actors":["Rina"]}' }),
    });
    const up = await call(
      first.port,
      'PUT',
      '/api/storage/assets/asset_restart-1?projectId=p1&kind=image&name=a.png&mimeType=image%2Fpng&createdAt=2026-12-15T10%3A00%3A00.000Z',
      { body: PNG }
    );
    assert.equal(up.status, 200);
    await first.stop();

    resetAuthStateForTests();
    const second = await startServer(dir);
    try {
      const kv = await call(second.port, 'GET', '/api/storage/kv');
      assert.equal(kv.json().entries.faceless_studio_actors_v1.value, '{"actors":["Rina"]}');
      const asset = await call(second.port, 'GET', '/api/storage/assets/asset_restart-1');
      assert.equal(asset.status, 200);
      assert.ok(asset.body.equals(PNG));
    } finally {
      await second.stop();
    }
  } finally {
    restore();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('storage: alamat (Host) tunnel berbeda membaca data yang sama', async () => {
  await withServer(async (port) => {
    await call(port, 'PUT', '/api/storage/kv/faceless_studio_state_v1', {
      body: JSON.stringify({ value: '{"dari":"pc"}' }),
      headers: { Host: 'tunnel-lama.trycloudflare.com' },
    });
    const hp = await call(port, 'GET', '/api/storage/kv', {
      headers: { Host: 'tunnel-baru.trycloudflare.com', Origin: 'https://tunnel-baru.trycloudflare.com' },
    });
    assert.equal(hp.status, 200);
    assert.equal(hp.json().entries.faceless_studio_state_v1.value, '{"dari":"pc"}');
  });
});

test('storage: aset diunggah mentah, diunduh utuh, nosniff, lalu dihapus', async () => {
  await withServer(async (port) => {
    const q =
      'projectId=p1&kind=image&name=a.png&mimeType=image%2Fpng&createdAt=2026-12-15T10%3A00%3A00.000Z';
    const up = await call(port, 'PUT', `/api/storage/assets/asset_1?${q}`, { body: PNG });
    assert.equal(up.status, 200);
    assert.equal(up.json().sizeBytes, PNG.length);

    const list = await call(port, 'GET', '/api/storage/assets?projectId=p1');
    assert.deepEqual(list.json().assets.map((a: { id: string }) => a.id), ['asset_1']);

    const metaRes = await call(port, 'GET', '/api/storage/assets/asset_1/meta');
    assert.equal(metaRes.status, 200);
    assert.equal(metaRes.json().meta.projectId, 'p1');
    assert.equal((await call(port, 'GET', '/api/storage/assets/nope/meta')).status, 404);

    const got = await call(port, 'GET', '/api/storage/assets/asset_1');
    assert.equal(got.status, 200);
    assert.equal(got.headers['content-type'], 'image/png');
    assert.equal(got.headers['x-content-type-options'], 'nosniff');
    assert.ok(got.body.equals(PNG));

    const evil = await call(port, 'PUT', `/api/storage/assets/..%2Fevil?${q}`, { body: PNG });
    assert.equal(evil.status, 400);
    const wrongMime = await call(
      port,
      'PUT',
      `/api/storage/assets/asset_2?${q.replace('image%2Fpng', 'text%2Fhtml')}`,
      { body: PNG }
    );
    assert.equal(wrongMime.status, 400);

    const del = await call(port, 'DELETE', '/api/storage/assets/asset_1');
    assert.equal(del.status, 200);
    const gone = await call(port, 'GET', '/api/storage/assets/asset_1');
    assert.equal(gone.status, 404);
  });
});

test('storage: backup lewat API, pulihkan, dan tanpa kunci API', async () => {
  await withServer(async (port, dir) => {
    process.env.PROVIDER_KEYS_FILE = path.join(dir, 'provider-keys.json');
    fs.writeFileSync(process.env.PROVIDER_KEYS_FILE, '{"keys":{"gemini":"RAHASIA-API-XYZ"}}', {
      mode: 0o600,
    });
    await call(port, 'PUT', '/api/storage/kv/faceless_studio_state_v1', {
      body: JSON.stringify({ value: '{"v":"asli"}' }),
    });
    const made = await call(port, 'POST', '/api/storage/backups', { body: '{}' });
    assert.equal(made.status, 200);
    const id = made.json().backup.id as string;

    await call(port, 'PUT', '/api/storage/kv/faceless_studio_state_v1', {
      body: JSON.stringify({ value: '{"v":"rusak"}' }),
    });
    const list = await call(port, 'GET', '/api/storage/backups');
    assert.ok(list.json().backups.some((b: { id: string }) => b.id === id));

    const rest = await call(port, 'POST', `/api/storage/backups/${id}/restore`, { body: '{}' });
    assert.equal(rest.status, 200);
    const kv = await call(port, 'GET', '/api/storage/kv');
    assert.equal(kv.json().entries.faceless_studio_state_v1.value, '{"v":"asli"}');

    const bad = await call(port, 'POST', '/api/storage/backups/..%2F..%2Fetc/restore', {
      body: '{}',
    });
    assert.equal(bad.status, 400);
    assert.ok(!list.body.toString().includes('RAHASIA-API-XYZ'));
  });
});

test('storage: sinkronisasi wajar tidak kena batas 20 permintaan/menit milik rute lain', async () => {
  await withServer(async (port) => {
    for (let i = 0; i < 60; i++) {
      const r = await call(port, 'PUT', '/api/storage/kv/faceless_studio_state_v1', {
        body: JSON.stringify({ value: `{"n":${i}}` }),
      });
      assert.equal(r.status, 200, `permintaan ke-${i + 1}`);
    }
  });
});

test('storage: status ringkas melaporkan jumlah data dan backup', async () => {
  await withServer(async (port) => {
    await call(port, 'PUT', '/api/storage/kv/faceless_studio_state_v1', {
      body: JSON.stringify({ value: '{}' }),
    });
    const r = await call(port, 'GET', '/api/storage/status');
    assert.equal(r.status, 200);
    const s = r.json();
    assert.equal(s.kvCount, 1);
    assert.equal(s.assetCount, 0);
    assert.equal(typeof s.backupCount, 'number');
    assert.ok(!JSON.stringify(s).includes(os.tmpdir()), 'path server tidak bocor');
  });
});
