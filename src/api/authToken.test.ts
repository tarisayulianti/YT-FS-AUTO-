import assert from 'node:assert/strict';
import test from 'node:test';
import { ClientApiError, getProviderStatus } from './client';
import { apiAuthHeaders, clearApiToken, getApiToken, setApiToken } from './authToken';

function installFakeBrowser(promptAnswer: string | null) {
  const store = new Map<string, string>();
  const g = globalThis as unknown as Record<string, unknown>;
  const prev = { localStorage: g.localStorage, window: g.window };
  g.localStorage = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, v),
    removeItem: (k: string) => void store.delete(k),
  };
  let prompts = 0;
  g.window = {
    prompt: () => {
      prompts += 1;
      return promptAnswer;
    },
  };
  return {
    store,
    prompts: () => prompts,
    restore: () => {
      g.localStorage = prev.localStorage;
      g.window = prev.window;
    },
  };
}

test('apiAuthHeaders: kosong tanpa token, Bearer bila token tersimpan', () => {
  const env = installFakeBrowser(null);
  try {
    assert.deepEqual(apiAuthHeaders(), {});
    setApiToken('  token-rahasia-1234567890  ');
    assert.equal(getApiToken(), 'token-rahasia-1234567890');
    assert.deepEqual(apiAuthHeaders(), { Authorization: 'Bearer token-rahasia-1234567890' });
    clearApiToken();
    assert.deepEqual(apiAuthHeaders(), {});
  } finally {
    env.restore();
  }
});

test('401 dari server: klien meminta token sekali, menyimpannya, lalu mengulang permintaan', async () => {
  const env = installFakeBrowser('token-benar-1234567890');
  const originalFetch = globalThis.fetch;
  const seenAuth: Array<string | null> = [];
  globalThis.fetch = (async (_url: unknown, init?: RequestInit) => {
    const auth = (init?.headers as Record<string, string> | undefined)?.Authorization ?? null;
    seenAuth.push(auth);
    if (auth !== 'Bearer token-benar-1234567890') {
      return new Response(
        JSON.stringify({ error: { code: 'unauthorized', message: 'Token akses diperlukan' } }),
        { status: 401 }
      );
    }
    return new Response(JSON.stringify({ providers: [] }), { status: 200 });
  }) as typeof fetch;
  try {
    await getProviderStatus();
    assert.deepEqual(seenAuth, [null, 'Bearer token-benar-1234567890']);
    assert.equal(env.prompts(), 1);
    assert.equal(env.store.get('fs.apiToken'), 'token-benar-1234567890');
  } finally {
    globalThis.fetch = originalFetch;
    env.restore();
  }
});

test('401 berulang dengan token salah: token dibuang dan error unauthorized dilempar (tanpa loop)', async () => {
  const env = installFakeBrowser('token-salah-1234567890');
  const originalFetch = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = (async () => {
    calls += 1;
    return new Response(
      JSON.stringify({ error: { code: 'unauthorized', message: 'Token akses salah' } }),
      { status: 401 }
    );
  }) as typeof fetch;
  try {
    await assert.rejects(
      () => getProviderStatus(),
      (err: unknown) => err instanceof ClientApiError && err.code === 'unauthorized' && err.status === 401
    );
    assert.equal(calls, 2);
    assert.equal(env.store.has('fs.apiToken'), false);
  } finally {
    globalThis.fetch = originalFetch;
    env.restore();
  }
});

test('403 (Host/Origin ditolak) tidak memicu permintaan token', async () => {
  const env = installFakeBrowser('apa-saja-1234567890123');
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async () =>
    new Response(
      JSON.stringify({ error: { code: 'unauthorized', message: 'Host tidak diizinkan' } }),
      { status: 403 }
    )) as typeof fetch;
  try {
    await assert.rejects(() => getProviderStatus(), (err: unknown) => err instanceof ClientApiError && err.status === 403);
    assert.equal(env.prompts(), 0);
  } finally {
    globalThis.fetch = originalFetch;
    env.restore();
  }
});
