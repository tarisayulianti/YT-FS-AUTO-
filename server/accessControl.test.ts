import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import type { AddressInfo } from 'node:net';
import { createApp } from '../server';
import { networkExposureProblem } from './accessControl';
import { resetAuthStateForTests } from './auth';

const ENV_KEYS = [
  'API_ACCESS_TOKEN',
  'ALLOWED_HOSTS',
  'ALLOWED_ORIGINS',
  'ALLOW_UNAUTHENTICATED_NETWORK',
  'HOST',
  'RATE_LIMIT_PER_MIN',
  'NODE_ENV',
  'PROFILES_FILE',
  'PROVIDER_KEYS_FILE',
] as const;

async function withApp(
  env: Partial<Record<(typeof ENV_KEYS)[number], string>>,
  fn: (port: number) => Promise<void>
): Promise<void> {
  const prev: Record<string, string | undefined> = {};
  for (const k of ENV_KEYS) {
    prev[k] = process.env[k];
    delete process.env[k];
  }
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fs-access-'));
  process.env.PROVIDER_KEYS_FILE = path.join(dir, 'provider-keys.json');
  process.env.PROFILES_FILE = path.join(dir, 'profiles.json');
  process.env.RATE_LIMIT_PER_MIN = '1000';
  process.env.NODE_ENV = 'production'; // hindari Vite dev middleware
  Object.assign(process.env, env);
  resetAuthStateForTests();
  const distDir = path.join(dir, 'dist');
  fs.mkdirSync(distDir);
  fs.writeFileSync(path.join(distDir, 'index.html'), '<html></html>');
  const app = await createApp({ distDir });
  const server = await new Promise<ReturnType<typeof app.listen>>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  try {
    await fn((server.address() as AddressInfo).port);
  } finally {
    server.closeAllConnections();
    await new Promise((r) => server.close(r));
    for (const k of ENV_KEYS) {
      if (prev[k] === undefined) delete process.env[k];
      else process.env[k] = prev[k];
    }
    resetAuthStateForTests();
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

/** fetch bawaan Node melarang header Host/Origin palsu, jadi pakai http.request. */
function call(
  port: number,
  p: string,
  headers: Record<string, string> = {},
  method = 'GET'
): Promise<{ status: number; body: string }> {
  return new Promise((resolve, reject) => {
    const req = http.request(
      { host: '127.0.0.1', port, path: p, method, headers, agent: false },
      (res) => {
        let body = '';
        res.on('data', (c) => (body += c));
        res.on('end', () => resolve({ status: res.statusCode ?? 0, body }));
      }
    );
    req.on('error', reject);
    req.end();
  });
}

const TOKEN = 'token-uji-yang-cukup-panjang-123456';

test('networkExposureProblem: lokal aman; jaringan tanpa token ditolak kecuali opt-out eksplisit', () => {
  assert.equal(networkExposureProblem({ host: '127.0.0.1', apiAccessToken: '', allowUnauthenticatedNetwork: false }), null);
  assert.equal(networkExposureProblem({ host: 'localhost', apiAccessToken: '', allowUnauthenticatedNetwork: false }), null);
  assert.match(
    networkExposureProblem({ host: '0.0.0.0', apiAccessToken: '', allowUnauthenticatedNetwork: false }) ?? '',
    /API_ACCESS_TOKEN/
  );
  assert.equal(networkExposureProblem({ host: '0.0.0.0', apiAccessToken: TOKEN, allowUnauthenticatedNetwork: false }), null);
  assert.equal(networkExposureProblem({ host: '0.0.0.0', apiAccessToken: '', allowUnauthenticatedNetwork: true }), null);
  assert.match(
    networkExposureProblem({ host: '127.0.0.1', apiAccessToken: 'pendek', allowUnauthenticatedNetwork: false }) ?? '',
    /16/
  );
});

test('token: /api wajib Authorization Bearer yang benar; healthz dikecualikan', async () => {
  await withApp({ API_ACCESS_TOKEN: TOKEN }, async (port) => {
    const none = await call(port, '/api/profiles');
    assert.equal(none.status, 401);
    assert.equal(JSON.parse(none.body).error.code, 'unauthorized');
    assert.equal((await call(port, '/api/profiles', { Authorization: 'Bearer salah' })).status, 401);
    assert.equal((await call(port, '/api/profiles', { Authorization: `Basic ${TOKEN}` })).status, 401);
    assert.equal((await call(port, '/api/profiles', { Authorization: `Bearer ${TOKEN}` })).status, 200);
    assert.equal((await call(port, '/api/healthz')).status, 200);
    // Aksi berbahaya tanpa token juga ditolak.
    assert.equal((await call(port, '/api/providers/gemini/connect', {}, 'POST')).status, 401);
    assert.equal((await call(port, '/api/profiles', {}, 'PUT')).status, 401);
  });
});

test('tanpa token (mode lokal): Host asing ditolak (DNS rebinding), localhost/127.0.0.1/[::1] lolos', async () => {
  await withApp({}, async (port) => {
    const evil = await call(port, '/api/profiles', { Host: 'evil.example.com' });
    assert.equal(evil.status, 403);
    assert.equal(JSON.parse(evil.body).error.code, 'unauthorized');
    assert.equal((await call(port, '/api/profiles', { Host: `127.0.0.1:${port}` })).status, 200);
    assert.equal((await call(port, '/api/profiles', { Host: `localhost:${port}` })).status, 200);
    assert.equal((await call(port, '/api/profiles', { Host: `[::1]:${port}` })).status, 200);
    assert.equal((await call(port, '/api/profiles')).status, 200); // curl biasa
  });
});

test('tanpa token: Origin lintas-situs ditolak, same-origin dan ALLOWED_ORIGINS lolos', async () => {
  await withApp({}, async (port) => {
    const host = `127.0.0.1:${port}`;
    const cross = await call(port, '/api/profiles', { Host: host, Origin: 'https://evil.example.com' });
    assert.equal(cross.status, 403);
    assert.equal((await call(port, '/api/profiles', { Host: host, Origin: 'null' })).status, 403);
    assert.equal((await call(port, '/api/profiles', { Host: host, Origin: `http://${host}` })).status, 200);
  });
  await withApp({ ALLOWED_ORIGINS: 'https://studio.example.com' }, async (port) => {
    const ok = await call(port, '/api/profiles', {
      Host: `127.0.0.1:${port}`,
      Origin: 'https://studio.example.com',
    });
    assert.equal(ok.status, 200);
  });
});

test('ALLOWED_HOSTS mengizinkan tunnel/domain sendiri pada mode lokal', async () => {
  await withApp({ ALLOWED_HOSTS: 'studio.example.com' }, async (port) => {
    const ok = await call(port, '/api/profiles', {
      Host: 'studio.example.com',
      Origin: 'https://studio.example.com',
    });
    assert.equal(ok.status, 200);
    assert.equal((await call(port, '/api/profiles', { Host: 'evil.example.com' })).status, 403);
  });
});

test('ALLOWED_HOSTS wildcard *.domain: subdomain tunnel lolos, domain telanjang & label ganda ditolak', async () => {
  await withApp({ ALLOWED_HOSTS: '*.tunnelmole.net' }, async (port) => {
    const ok = await call(port, '/api/profiles', {
      Host: 'abc123-ip-1-2-3-4.tunnelmole.net',
      Origin: 'https://abc123-ip-1-2-3-4.tunnelmole.net',
    });
    assert.equal(ok.status, 200);
    assert.equal((await call(port, '/api/profiles', { Host: 'tunnelmole.net' })).status, 403);
    assert.equal((await call(port, '/api/profiles', { Host: 'a.b.tunnelmole.net' })).status, 403);
    assert.equal((await call(port, '/api/profiles', { Host: 'eviltunnelmole.net' })).status, 403);
    assert.equal((await call(port, '/api/profiles', { Host: 'x.tunnelmole.net.evil.com' })).status, 403);
  });
});

test('PUT /api/profiles dari Origin asing tidak menimpa profil', async () => {
  await withApp({}, async (port) => {
    const res = await call(
      port,
      '/api/profiles',
      { Host: `127.0.0.1:${port}`, Origin: 'https://evil.example.com', 'Content-Type': 'application/json' },
      'PUT'
    );
    assert.equal(res.status, 403);
  });
});
