import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import type { AddressInfo } from 'node:net';
import {
  cacheControlForStaticPath,
  createApp,
  HASHED_ASSET_CACHE_CONTROL,
  INDEX_CACHE_CONTROL,
} from '../server';

test('cache header: index segar, asset ber-hash immutable', async () => {
  assert.equal(cacheControlForStaticPath('/dist/index.html'), INDEX_CACHE_CONTROL);
  assert.equal(cacheControlForStaticPath('/dist/sw.js'), INDEX_CACHE_CONTROL);
  assert.equal(
    cacheControlForStaticPath('/dist/assets/Ideas-Csmn97JY.js'),
    HASHED_ASSET_CACHE_CONTROL
  );
  assert.equal(cacheControlForStaticPath('/dist/assets/logo.svg'), undefined);

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fs-static-cache-'));
  fs.mkdirSync(path.join(tmpDir, 'assets'));
  fs.writeFileSync(path.join(tmpDir, 'index.html'), '<!doctype html><title>ok</title>');
  fs.writeFileSync(path.join(tmpDir, 'assets', 'Ideas-Csmn97JY.js'), 'export default 1;');

  const prevNodeEnv = process.env.NODE_ENV;
  let server: ReturnType<Awaited<ReturnType<typeof createApp>>['listen']> | undefined;
  try {
    process.env.NODE_ENV = 'production';
    const app = await createApp({ distDir: tmpDir });
    server = await new Promise<ReturnType<typeof app.listen>>((resolve) => {
      const listening = app.listen(0, '127.0.0.1', () => resolve(listening));
    });
    const { port } = server.address() as AddressInfo;
    const base = `http://127.0.0.1:${port}`;

    const indexRes = await fetch(`${base}/`);
    assert.equal(indexRes.status, 200);
    assert.equal(indexRes.headers.get('cache-control'), INDEX_CACHE_CONTROL);

    const fallbackRes = await fetch(`${base}/tab/ideas`);
    assert.equal(fallbackRes.status, 200);
    assert.equal(fallbackRes.headers.get('cache-control'), INDEX_CACHE_CONTROL);

    const assetRes = await fetch(`${base}/assets/Ideas-Csmn97JY.js`);
    assert.equal(assetRes.status, 200);
    assert.equal(assetRes.headers.get('cache-control'), HASHED_ASSET_CACHE_CONTROL);
  } finally {
    if (server) {
      const closing = server;
      await new Promise<void>((resolve) => closing.close(() => resolve()));
    }
    fs.rmSync(tmpDir, { recursive: true, force: true });
    if (prevNodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = prevNodeEnv;
  }
});
