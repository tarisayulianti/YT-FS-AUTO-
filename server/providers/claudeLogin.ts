import { execFile } from 'node:child_process';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { CLAUDE_LOGIN_MODELS } from '../../shared/constants';
import {
  combineAbortSignals,
  ProviderCallError,
  sanitizeErrorMessage,
  type LLMProvider,
  type LLMRequest,
  type LLMResponse,
} from './types';

/**
 * Provider Claude (login): memanggil bridge A2A lokal saja
 * (~/workspace/a2a-claude-bridge, instance teks-saja per model,
 * bind 127.0.0.1). Auth = login langganan Claude Code di VM,
 * BUKAN ANTHROPIC_API_KEY. Bridge tidak pernah diekspos ke tunnel;
 * Faceless server yang meneruskan panggilan dari localhost.
 *
 * Satu instance bridge per model karena a2a-claude tidak punya
 * override model per request: port memetakan model yang benar-benar
 * jalan (terverifikasi dari artifact trace bridge 14 Des 2026).
 */
export const CLAUDE_LOGIN_BRIDGE_PORTS: Record<string, number> = {
  'claude-opus-5-5': 3033,
  'claude-sonnet-5-5': 3031,
  'claude-haiku-5-5': 3032,
};

export type ClaudeLoginState = 'connected' | 'not_logged_in' | 'bridge_down' | 'unknown';

interface ClaudeLoginStatus {
  state: ClaudeLoginState;
  subscriptionType?: string;
  checkedAt: number;
}

let cachedStatus: ClaudeLoginStatus = { state: 'unknown', checkedAt: 0 };
let lastTestOkAt = 0;

type FetchFn = typeof fetch;
let fetchOverride: FetchFn | null = null;
let authStatusOverride: (() => Promise<{ loggedIn: boolean; subscriptionType?: string }>) | null =
  null;

/** Hanya untuk tes unit: suntik fetch/auth palsu, jangan dipakai produksi. */
export function __setClaudeLoginTestHooks(hooks: {
  fetchFn?: FetchFn | null;
  authStatus?: (() => Promise<{ loggedIn: boolean; subscriptionType?: string }>) | null;
  status?: ClaudeLoginStatus | null;
}): void {
  if ('fetchFn' in hooks) fetchOverride = hooks.fetchFn ?? null;
  if ('authStatus' in hooks) authStatusOverride = hooks.authStatus ?? null;
  if ('status' in hooks && hooks.status) cachedStatus = hooks.status;
}

function bridgeFetch(): FetchFn {
  return fetchOverride ?? fetch;
}

function bridgeBaseUrl(model: string): string | null {
  const port = CLAUDE_LOGIN_BRIDGE_PORTS[model.trim()];
  return port ? `http://127.0.0.1:${port}` : null;
}

async function readAuthStatus(): Promise<{ loggedIn: boolean; subscriptionType?: string }> {
  if (authStatusOverride) return authStatusOverride();
  const cli = process.env.CLAUDE_CLI_PATH?.trim() || join(homedir(), '.local', 'bin', 'claude');
  return new Promise((resolve) => {
    // Env API key dibuang: status harus mencerminkan login langganan saja.
    const env = { ...process.env };
    delete env.ANTHROPIC_API_KEY;
    delete env.ANTHROPIC_AUTH_TOKEN;
    delete env.ANTHROPIC_BASE_URL;
    execFile(cli, ['auth', 'status'], { timeout: 8000, env }, (err, stdout) => {
      if (err && !stdout) return resolve({ loggedIn: false });
      try {
        const parsed = JSON.parse(stdout) as {
          loggedIn?: boolean;
          subscriptionType?: string;
        };
        resolve({
          loggedIn: parsed.loggedIn === true,
          subscriptionType: parsed.subscriptionType,
        });
      } catch {
        resolve({ loggedIn: false });
      }
    });
  });
}

async function bridgeHealthy(baseUrl: string): Promise<boolean> {
  try {
    const res = await bridgeFetch()(`${baseUrl}/health`, {
      signal: AbortSignal.timeout(2000),
    });
    return res.ok;
  } catch {
    return false;
  }
}

/** Segarkan status bridge+login (cache 10 dtk). Dipanggil layar Koneksi. */
export async function refreshClaudeLoginStatus(
  force = false
): Promise<ClaudeLoginStatus> {
  if (!force && Date.now() - cachedStatus.checkedAt < 10_000 && cachedStatus.state !== 'unknown') {
    return cachedStatus;
  }
  const [auth, healthy] = await Promise.all([
    readAuthStatus(),
    bridgeHealthy('http://127.0.0.1:3031'),
  ]);
  cachedStatus = {
    state: !healthy ? 'bridge_down' : auth.loggedIn ? 'connected' : 'not_logged_in',
    subscriptionType: auth.subscriptionType,
    checkedAt: Date.now(),
  };
  return cachedStatus;
}

export function getClaudeLoginStatus(): ClaudeLoginStatus {
  return cachedStatus;
}

function stateError(state: ClaudeLoginState): ProviderCallError {
  if (state === 'bridge_down') {
    return new ProviderCallError(
      'capability_missing',
      503,
      'Bridge Claude lokal mati (127.0.0.1:3031-3033 tidak menjawab). Hidupkan bridge Claude di VM, lalu coba lagi.',
      true
    );
  }
  if (state === 'not_logged_in') {
    return new ProviderCallError(
      'capability_missing',
      401,
      'Claude belum login di VM. Login Claude Code dulu (langganan), lalu coba lagi.',
      false
    );
  }
  return new ProviderCallError(
    'capability_missing',
    503,
    'Status Claude (login) belum diketahui. Buka layar Koneksi lalu klik Tes.',
    true
  );
}

function mapBridgeError(raw: string, httpStatus: number): ProviderCallError {
  const msg = sanitizeErrorMessage(raw);
  const lower = msg.toLowerCase();
  if (/usage limit|rate.?limit|quota|too many requests|429|limit.*(reached|exceeded|reset)/.test(lower)) {
    return new ProviderCallError(
      'rate_limited',
      429,
      `Batas langganan Claude tercapai: ${msg}`,
      true,
      { errorKind: 'rate_limit', upstreamStatus: httpStatus, sanitizedMessage: msg }
    );
  }
  if (/not logged in|unauthorized|authentication|401|403|oauth|token.*expired|login/.test(lower)) {
    cachedStatus = { state: 'not_logged_in', checkedAt: Date.now() };
    return new ProviderCallError(
      'capability_missing',
      401,
      `Claude belum login / sesi login kedaluwarsa di VM: ${msg}`,
      false,
      { errorKind: 'authentication_error', upstreamStatus: httpStatus, sanitizedMessage: msg }
    );
  }
  if (/overloaded|unavailable|503|529/.test(lower)) {
    return new ProviderCallError(
      'provider_error',
      503,
      `Layanan Claude sedang tidak tersedia sementara: ${msg}`,
      true,
      { errorKind: 'upstream_unavailable', upstreamStatus: httpStatus, sanitizedMessage: msg }
    );
  }
  return new ProviderCallError(
    'provider_error',
    httpStatus >= 400 && httpStatus < 600 ? httpStatus : 502,
    `Panggilan Claude (login) gagal: ${msg}`,
    httpStatus >= 500,
    { errorKind: 'provider_error', upstreamStatus: httpStatus, sanitizedMessage: msg }
  );
}

interface BridgeResult {
  text: string;
  model?: string;
  tokens?: number;
}

async function callBridge(
  model: string,
  prompt: string,
  timeoutMs: number,
  callerSignal?: AbortSignal
): Promise<BridgeResult> {
  const baseUrl = bridgeBaseUrl(model);
  if (!baseUrl) {
    throw new ProviderCallError(
      'invalid_request',
      400,
      `Model Claude "${model}" tidak tersedia lewat bridge login. Model yang jalan: ${CLAUDE_LOGIN_MODELS.map((m) => m.id).join(', ')}.`,
      false
    );
  }
  const status = await refreshClaudeLoginStatus();
  if (status.state !== 'connected') throw stateError(status.state);

  const { signal, cleanup, isCallerAborted } = combineAbortSignals(callerSignal, timeoutMs);
  let res: Response;
  try {
    res = await bridgeFetch()(`${baseUrl}/a2a/jsonrpc`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: '1',
        method: 'message/send',
        params: {
          message: {
            kind: 'message',
            messageId: `fs-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
            role: 'user',
            parts: [{ kind: 'text', text: prompt }],
          },
        },
      }),
      signal,
    });
  } catch (err) {
    cleanup();
    if (isCallerAborted()) {
      throw new ProviderCallError('timeout', 499, 'Permintaan Claude dibatalkan.', false);
    }
    if (err instanceof Error && (err.name === 'AbortError' || err.name === 'TimeoutError')) {
      throw new ProviderCallError(
        'timeout',
        504,
        `Permintaan ke Claude melewati batas waktu lokal (${Math.round(timeoutMs / 1000)} detik).`,
        true,
        { errorKind: 'local_timeout' }
      );
    }
    cachedStatus = { state: 'bridge_down', checkedAt: Date.now() };
    throw stateError('bridge_down');
  }
  cleanup();

  const body = (await res.json().catch(() => null)) as {
    result?: {
      status?: { state?: string; message?: { parts?: Array<{ kind?: string; text?: string }> } };
      artifacts?: Array<{
        name?: string;
        parts?: Array<{
          kind?: string;
          text?: string;
          data?: { model?: string; usage?: { input_tokens?: number; output_tokens?: number } };
        }>;
      }>;
      metadata?: { 'x-usage'?: { inputTokens?: number; outputTokens?: number } };
    };
    error?: { message?: string; code?: number };
  } | null;

  if (!res.ok || !body || body.error) {
    throw mapBridgeError(body?.error?.message ?? `HTTP ${res.status} dari bridge Claude`, res.status);
  }
  const result = body.result ?? {};
  const state = result.status?.state;
  let text = '';
  let resolvedModel: string | undefined;
  let tokens: number | undefined;
  for (const artifact of result.artifacts ?? []) {
    for (const part of artifact.parts ?? []) {
      if (part.kind === 'data' && part.data?.model) resolvedModel = part.data.model;
      if (part.kind === 'data' && part.data?.usage) {
        tokens =
          (part.data.usage.input_tokens ?? 0) + (part.data.usage.output_tokens ?? 0);
      }
      if (artifact.name === 'response' && part.kind === 'text' && part.text) {
        text += part.text;
      }
    }
  }
  const usage = result.metadata?.['x-usage'];
  if (usage && (usage.inputTokens || usage.outputTokens)) {
    tokens = (usage.inputTokens ?? 0) + (usage.outputTokens ?? 0);
  }
  if (state && state !== 'completed') {
    const errText =
      result.status?.message?.parts
        ?.filter((p) => p.kind === 'text')
        .map((p) => p.text)
        .join(' ') || text || `Task bridge berakhir dengan status ${state}`;
    throw mapBridgeError(errText, 502);
  }
  if (!text.trim()) {
    throw new ProviderCallError(
      'provider_error',
      502,
      'Claude (login) mengembalikan jawaban kosong.',
      true,
      { errorKind: 'provider_error' }
    );
  }
  return { text: text.trim(), model: resolvedModel, tokens };
}

function extractJson(text: string): unknown {
  const cleaned = text
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/, '');
  try {
    return JSON.parse(cleaned);
  } catch {
    const start = cleaned.indexOf('{');
    const end = cleaned.lastIndexOf('}');
    if (start >= 0 && end > start) {
      return JSON.parse(cleaned.slice(start, end + 1));
    }
    throw new Error('bukan JSON');
  }
}

export const claudeLoginProvider: LLMProvider = {
  id: 'claude-login',
  name: 'Claude (login)',
  capabilities: {
    // Bridge teks-saja: JSON dipaksakan lewat instruksi prompt + skema,
    // bukan structured output native. Tanpa search/gambar/video.
    jsonSchema: false,
    jsonObject: true,
    search: false,
    video: false,
    image: false,
  },
  isAvailable: () => cachedStatus.state === 'connected',
  isTested: () => lastTestOkAt > 0,
  statusNote: () => {
    switch (cachedStatus.state) {
      case 'connected':
        return `Terhubung via login langganan Claude${cachedStatus.subscriptionType ? ` (${cachedStatus.subscriptionType})` : ''} di VM, tanpa API key.`;
      case 'not_logged_in':
        return 'Belum login: login Claude Code di VM dulu.';
      case 'bridge_down':
        return 'Bridge mati: bridge Claude lokal (127.0.0.1:3031-3033) tidak menjawab.';
      default:
        return 'Status belum diperiksa. Klik Tes di layar Koneksi.';
    }
  },

  async generate(req: LLMRequest, model: string): Promise<LLMResponse> {
    if (req.media && req.media.length > 0) {
      throw new ProviderCallError(
        'capability_missing',
        400,
        'Claude (login) lewat bridge teks-saja tidak menerima gambar/video. Gunakan Gemini untuk media.',
        false
      );
    }
    const parts = [req.system];
    for (const m of req.messages) {
      parts.push(m.role === 'assistant' ? `Asisten sebelumnya:\n${m.content}` : m.content);
    }
    if (req.jsonMode !== 'prompt_only') {
      parts.push(
        'WAJIB: jawab HANYA dengan satu objek JSON valid, tanpa markdown, tanpa teks lain di luar JSON.' +
          (req.jsonSchema
            ? `\nJSON harus mengikuti skema ini:\n${JSON.stringify(req.jsonSchema)}`
            : '')
      );
    }
    parts.push(
      `Batas jawaban sekitar ${req.maxTokens} token. Jangan pakai tool, jangan baca/ubah file.`
    );
    const result = await callBridge(model, parts.join('\n\n'), req.timeoutMs, req.signal);
    if (req.jsonMode === 'prompt_only') {
      return { text: result.text, tokens: result.tokens };
    }
    try {
      return { json: extractJson(result.text), text: result.text, tokens: result.tokens };
    } catch {
      // Biarkan agentRunner yang menangani output bukan JSON (repair pass).
      return { text: result.text, tokens: result.tokens };
    }
  },

  async testConnection(model: string) {
    const start = Date.now();
    await refreshClaudeLoginStatus(true);
    const result = await callBridge(
      model,
      'Jawab persis satu kata: OK. Jangan pakai tool apa pun.',
      60_000
    );
    lastTestOkAt = Date.now();
    return {
      latencyMs: Date.now() - start,
      message: `Koneksi Claude (login) berhasil — model ${result.model ?? model} merespons: "${result.text.slice(0, 40)}".`,
    };
  },
};
