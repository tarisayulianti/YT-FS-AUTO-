import assert from 'node:assert/strict';
import test from 'node:test';
import { ClientApiError, runAgent } from './client';

test('404 non-JSON (tunnel mati) dijelaskan spesifik, bukan generik', async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () =>
    new Response('No matching tunnelmole domain', { status: 404 });
  try {
    await assert.rejects(
      () => runAgent({} as never),
      (err: unknown) => {
        assert.ok(err instanceof ClientApiError);
        assert.equal(err.status, 404);
        assert.match(err.message, /\/api\/agent\/run/);
        assert.match(err.message, /link tunnel kemungkinan sudah mati/);
        assert.doesNotMatch(err.message, /^Permintaan gagal dengan status HTTP 404\.$/);
        return true;
      }
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('error JSON server diteruskan apa adanya', async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () =>
    new Response(
      JSON.stringify({ error: { code: 'invalid_request', message: 'Payload tidak valid: x' } }),
      { status: 400, headers: { 'Content-Type': 'application/json' } }
    );
  try {
    await assert.rejects(
      () => runAgent({} as never),
      (err: unknown) => {
        assert.ok(err instanceof ClientApiError);
        assert.equal(err.message, 'Payload tidak valid: x');
        return true;
      }
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
});
