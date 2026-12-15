import assert from 'node:assert/strict';
import test from 'node:test';
import {
  __setClaudeLoginTestHooks,
  claudeLoginProvider,
  refreshClaudeLoginStatus,
} from './providers/claudeLogin';
import { validateConfig } from './validation';

function bridgeResponse(text: string, model = 'claude-sonnet-5-5') {
  return new Response(
    JSON.stringify({
      jsonrpc: '2.0',
      id: '1',
      result: {
        kind: 'task',
        id: 't1',
        status: { state: 'completed' },
        artifacts: [
          {
            name: 'trace.lifecycle',
            parts: [{ kind: 'data', data: { model, usage: { input_tokens: 3, output_tokens: 2 } } }],
          },
          { name: 'response', parts: [{ kind: 'text', text }] },
        ],
      },
    }),
    { status: 200, headers: { 'Content-Type': 'application/json' } }
  );
}

function installMockBridge(handler: (url: string, body: string) => Response) {
  const calls: Array<{ url: string; body: string }> = [];
  __setClaudeLoginTestHooks({
    authStatus: async () => ({ loggedIn: true, subscriptionType: 'pro' }),
    status: { state: 'unknown', checkedAt: 0 },
    fetchFn: (async (url: string | URL | Request, init?: RequestInit) => {
      const u = String(url);
      calls.push({ url: u, body: String(init?.body ?? '') });
      if (u.endsWith('/health')) return new Response('{"status":"healthy"}', { status: 200 });
      return handler(u, String(init?.body ?? ''));
    }) as typeof fetch,
  });
  return calls;
}

test('Claude (login): status terhubung dari bridge sehat + login, tes per model ke port modelnya', async () => {
  const calls = installMockBridge(() => bridgeResponse('OK'));
  const status = await refreshClaudeLoginStatus(true);
  assert.equal(status.state, 'connected');
  assert.equal(claudeLoginProvider.isAvailable(), true);
  const res = await claudeLoginProvider.testConnection('claude-haiku-5-5');
  assert.match(res.message, /Claude \(login\) berhasil/);
  assert.ok(
    calls.some((c) => c.url === 'http://127.0.0.1:3032/a2a/jsonrpc'),
    'model haiku harus ke bridge port 3032'
  );
});

test('Claude (login): generate JSON lewat bridge, tanpa pindah provider', async () => {
  installMockBridge(() => bridgeResponse('{"ok":true}'));
  await refreshClaudeLoginStatus(true);
  const res = await claudeLoginProvider.generate(
    {
      system: 'Sistem',
      messages: [{ role: 'user', content: 'Buat JSON ok' }],
      schemaId: 'orchestrator',
      jsonSchema: { type: 'object' },
      jsonMode: 'json_object',
      temperature: null,
      maxTokens: 512,
      useSearch: false,
      timeoutMs: 30000,
    },
    'claude-sonnet-5-5'
  );
  assert.deepEqual(res.json, { ok: true });
  assert.equal(res.tokens, 5);
});

test('Claude (login): bridge mati dan belum login error jujur', async () => {
  __setClaudeLoginTestHooks({
    authStatus: async () => ({ loggedIn: true }),
    status: { state: 'unknown', checkedAt: 0 },
    fetchFn: (async () => {
      throw new Error('connect ECONNREFUSED');
    }) as typeof fetch,
  });
  assert.equal((await refreshClaudeLoginStatus(true)).state, 'bridge_down');
  await assert.rejects(
    () => claudeLoginProvider.testConnection('claude-sonnet-5-5'),
    /Bridge Claude lokal mati/
  );

  __setClaudeLoginTestHooks({
    authStatus: async () => ({ loggedIn: false }),
    status: { state: 'unknown', checkedAt: 0 },
    fetchFn: (async () => new Response('{}', { status: 200 })) as typeof fetch,
  });
  assert.equal((await refreshClaudeLoginStatus(true)).state, 'not_logged_in');
  await assert.rejects(
    () => claudeLoginProvider.testConnection('claude-sonnet-5-5'),
    /belum login/i
  );
});

test('Claude (login): batas langganan dipetakan rate_limited, model asing ditolak', async () => {
  installMockBridge(
    () =>
      new Response(
        JSON.stringify({ error: { code: -32000, message: 'Usage limit reached, resets later' } }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )
  );
  await refreshClaudeLoginStatus(true);
  await assert.rejects(
    () => claudeLoginProvider.testConnection('claude-opus-5-5'),
    /Batas langganan Claude/
  );
  await assert.rejects(
    () => claudeLoginProvider.testConnection('claude-asing-9'),
    /tidak tersedia lewat bridge/
  );
});

test('Claude (login): config valid hanya model bridge, media ditolak jujur', async () => {
  installMockBridge(() => bridgeResponse('OK'));
  await refreshClaudeLoginStatus(true);
  const cfg = {
    agentId: 'orchestrator',
    providerId: 'claude-login',
    model: 'claude-sonnet-5-5',
    fallbackModels: [],
    temperature: null,
    maxTokens: 1024,
    timeoutMs: 60000,
    jsonMode: 'json_object',
    useSearch: false,
    searchMode: 'single',
    customBaseUrl: '',
    autoFreeFallbackModel: '',
  } as const;
  assert.equal(validateConfig(cfg, claudeLoginProvider).providerId, 'claude-login');
  assert.throws(
    () => validateConfig({ ...cfg, model: 'claude-asing-9' }, claudeLoginProvider),
    /allowlist/
  );
  assert.throws(
    () =>
      validateConfig(cfg, claudeLoginProvider, [
        { type: 'youtube_url', ref: 'https://youtube.com/watch?v=x' },
      ]),
    /tidak mendukung analisis video/
  );
  __setClaudeLoginTestHooks({ fetchFn: null, authStatus: null });
});
