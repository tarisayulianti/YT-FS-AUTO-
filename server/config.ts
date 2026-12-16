import { CLAUDE_LOGIN_MODELS, CLOUDFLARE_IMAGE_MODELS, MAX_TOKENS_LIMIT, PROVIDER_IDS } from '../shared/constants';
import {
  evaluateModelPolicy,
  isPatternFreeModel,
  type ModelPolicyConfig,
} from '../shared/modelPolicy';
import type { ProviderId } from '../shared/schemas';
import {
  getStoredProviderKey,
  isProviderDisabled,
  type ConnectableProviderId,
} from './providerKeys';
import {
  parseCustomBaseUrlAllowlist,
  resolveAllowedCustomBaseUrl,
} from '../shared/customProvider';

export interface ServerEnv {
  host: string;
  port: number;
  geminiApiKey: string;
  /** Base URL proxy Gemini lokal (GEMINI_BASE_URL). Kosong = endpoint resmi Google. */
  geminiBaseUrl: string;
  /** Base URL proxy Cloudflare lokal (CLOUDFLARE_BASE_URL). Kosong = provider mati. */
  cloudflareBaseUrl: string;
  /** Account ID Cloudflare (CLOUDFLARE_ACCOUNT_ID), bukan rahasia. */
  cloudflareAccountId: string;
  openrouterApiKey: string;
  openrouterBaseUrl: string;
  nousApiKey: string;
  nousOauthClientId: string;
  enableNousOAuth: boolean;
  customApiKey: string;
  /** Allowlist base URL Provider Kustom dari operator (sudah tervalidasi). */
  customBaseUrlAllowlist: string[];
  elevenlabsApiKey: string;
  rateLimitPerMin: number;
  strictRateLimitPerMin: number;
  storageRateLimitPerMin: number;
  dailyCallCap: number;
  dailyTokenCap: number;
  serverMaxTokensCap: number;
  bodyLimitMb: number;
  nodeEnv: string;
  isProd: boolean;
  trustProxy: boolean | number;
  geminiModelAllowlist: string[];
  openrouterModelAllowlist: string[];
  nousModelAllowlist: string[];
  autoFreeFallback: boolean;
  /** Token akses API (env API_ACCESS_TOKEN). Kosong = mode lokal tanpa token. */
  apiAccessToken: string;
  /** Host tambahan yang diizinkan pada mode lokal tanpa token (ALLOWED_HOSTS, CSV). */
  allowedHosts: string[];
  /** Origin tambahan yang diizinkan pada mode tanpa token (ALLOWED_ORIGINS, CSV). */
  allowedOrigins: string[];
  /** Opt-out eksplisit: jalankan di jaringan tanpa token (hanya di balik gateway tepercaya). */
  allowUnauthenticatedNetwork: boolean;
}

export const PROVIDER_ALLOWLIST: readonly ProviderId[] = ['gemini', 'claude-login', 'mock', 'custom']; // OpenRouter & Nous dihapus 14 Des 2026

/**
 * Allowlist base URL Provider Kustom (OpenAI-compatible) milik operator:
 * CUSTOM_BASE_URL_ALLOWLIST (CSV) di environment server. Browser boleh
 * memilih base URL per agent di Pengaturan Model, tetapi server hanya
 * memakainya bila persis cocok dengan allowlist ini setelah normalisasi;
 * URL asing/berbahaya fail-closed dan CUSTOM_API_KEY tidak pernah dikirim
 * ke sana. Entri allowlist yang tidak aman dibuang saat parse.
 */
export function getCustomBaseUrlAllowlist(
  env: Pick<ServerEnv, 'customBaseUrlAllowlist'> = getEnv()
): string[] {
  return env.customBaseUrlAllowlist;
}

/** Base URL kustom terpilih yang sah, atau null (belum diatur/di luar allowlist). */
export function resolveCustomProviderBaseUrl(
  rawUrl: string | null | undefined,
  env: Pick<ServerEnv, 'customBaseUrlAllowlist'> = getEnv()
): string | null {
  return resolveAllowedCustomBaseUrl(rawUrl, env.customBaseUrlAllowlist);
}

/**
 * URL dasar OpenRouter yang diizinkan.
 * Hanya https://openrouter.ai/api/v1 (resmi) atau http://127.0.0.1:8787/v1 / http://localhost:8787/v1 (proxy lokal).
 * URL lain akan fail-closed: provider tidak tersedia dan Authorization tidak dikirim.
 */
export const OPENROUTER_ALLOWED_BASE_URLS = [
  'https://openrouter.ai/api/v1',
  'http://127.0.0.1:8787/v1',
  'http://localhost:8787/v1',
] as const;

export function isOpenRouterBaseUrlAllowed(url: string): boolean {
  const normalized = url.trim().toLowerCase().replace(/\/+$/, '');
  return OPENROUTER_ALLOWED_BASE_URLS.some((allowed) => allowed.toLowerCase().replace(/\/+$/, '') === normalized);
}

export function getValidatedOpenRouterBaseUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim();
  if (isOpenRouterBaseUrlAllowed(trimmed)) {
    return trimmed.replace(/\/+$/, '');
  }
  // Fail-closed: return empty string to indicate invalid URL
  return '';
}

/**
 * Base URL Gemini yang diizinkan: kosong (endpoint resmi Google) atau proxy
 * vault lokal http://127.0.0.1:8789 / http://localhost:8789. Proxy lokal
 * memasang kunci asli dari Secure Vault, app hanya memegang placeholder.
 * URL lain fail-closed ke kosong (endpoint resmi), placeholder tidak dikirim
 * ke host asing.
 */
export const GEMINI_ALLOWED_BASE_URLS = [
  'http://127.0.0.1:8789',
  'http://localhost:8789',
] as const;

export function getValidatedGeminiBaseUrl(rawUrl: string): string {
  const normalized = rawUrl.trim().toLowerCase().replace(/\/+$/, '');
  if (!normalized) return '';
  return GEMINI_ALLOWED_BASE_URLS.some((allowed) => allowed === normalized)
    ? normalized
    : '';
}

/**
 * Base URL Cloudflare yang diizinkan: hanya proxy vault lokal
 * http://127.0.0.1:8791 / http://localhost:8791. Token asli ada di Secure
 * Vault di balik proxy; app tidak memegang token sama sekali. URL lain
 * fail-closed ke kosong (provider tidak tersedia).
 */
export const CLOUDFLARE_ALLOWED_BASE_URLS = [
  'http://127.0.0.1:8791',
  'http://localhost:8791',
] as const;

export function getValidatedCloudflareBaseUrl(rawUrl: string): string {
  const normalized = rawUrl.trim().toLowerCase().replace(/\/+$/, '');
  if (!normalized) return '';
  return CLOUDFLARE_ALLOWED_BASE_URLS.some((allowed) => allowed === normalized)
    ? normalized
    : '';
}

export function isLoopbackHost(host: string): boolean {
  const normalized = host.trim().toLowerCase().replace(/^\[|\]$/g, '');
  return normalized === '127.0.0.1' || normalized === 'localhost' || normalized === '::1';
}

function parseCsvEnv(raw: string | undefined): string[] {
  return (raw ?? '')
    .split(',')
    .map((item) => item.trim())
    .filter((item) => item.length > 0);
}

function getExplicitAllowlistForProvider(
  providerId: ProviderId,
  env: Pick<
    ServerEnv,
    'geminiModelAllowlist' | 'openrouterModelAllowlist' | 'nousModelAllowlist'
  >
): string[] {
  switch (providerId) {
    case 'gemini':
      return env.geminiModelAllowlist;
    case 'openrouter':
      return env.openrouterModelAllowlist;
    case 'nous':
      return env.nousModelAllowlist;
    default:
      return [];
  }
}

const catalogFreeModels = new Map<ProviderId, Set<string>>();

export function recordCatalogFreeModels(
  providerId: ProviderId,
  modelIds: Iterable<string>
): void {
  const next = new Set<string>();
  for (const id of modelIds) {
    const trimmed = id.trim();
    if (trimmed) next.add(trimmed);
  }
  catalogFreeModels.set(providerId, next);
}

export function clearCatalogFreeModelsForTests(): void {
  catalogFreeModels.clear();
  catalogModelSearchSupport.clear();
  catalogModelReasoning.clear();
}

/**
 * Info reasoning PER MODEL dari katalog provider (mis. OpenRouter:
 * reasoning.mandatory / default_enabled / supported_efforts).
 * Model tidak ada di peta = belum diketahui dari katalog.
 */
export interface CatalogModelReasoning {
  mandatory: boolean;
  defaultEnabled: boolean;
  supportedEfforts?: string[];
}

const catalogModelReasoning = new Map<ProviderId, Map<string, CatalogModelReasoning>>();

export function recordCatalogModelReasoning(
  providerId: ProviderId,
  entries: Iterable<readonly [string, CatalogModelReasoning]>
): void {
  const next = new Map<string, CatalogModelReasoning>();
  for (const [id, info] of entries) {
    const trimmed = id.trim();
    if (trimmed) next.set(trimmed, info);
  }
  catalogModelReasoning.set(providerId, next);
}

export function getCatalogModelReasoning(
  providerId: ProviderId,
  model: string
): CatalogModelReasoning | undefined {
  return catalogModelReasoning.get(providerId)?.get(model.trim());
}

/**
 * Dukungan pencarian web PER MODEL dari katalog provider yang pernah
 * dimuat server. Hanya nilai yang benar-benar dinyatakan katalog yang
 * dicatat; model yang tidak ada di peta = belum diketahui, bukan diklaim.
 */
const catalogModelSearchSupport = new Map<ProviderId, Map<string, boolean>>();

export function recordCatalogModelSearchSupport(
  providerId: ProviderId,
  entries: Iterable<readonly [string, boolean]>
): void {
  const next = new Map<string, boolean>();
  for (const [id, supported] of entries) {
    const trimmed = id.trim();
    if (trimmed) next.set(trimmed, supported);
  }
  catalogModelSearchSupport.set(providerId, next);
}

export function getCatalogModelSearchSupport(
  providerId: ProviderId,
  model: string
): boolean | undefined {
  return catalogModelSearchSupport.get(providerId)?.get(model.trim());
}

export function isImplicitlyAllowedFreeModel(providerId: ProviderId, model: string): boolean {
  const trimmed = model.trim();
  if (!trimmed) return false;
  if (catalogFreeModels.get(providerId)?.has(trimmed)) {
    return true;
  }
  return isPatternFreeModel(providerId, trimmed);
}

export function getEffectiveModelAllowlist(
  providerId: ProviderId,
  env: Pick<
    ServerEnv,
    | 'host'
    | 'geminiModelAllowlist'
    | 'openrouterModelAllowlist'
    | 'nousModelAllowlist'
  > = getEnv()
): string[] {
  if (providerId === 'mock') return [];
  // Hanya allowlist eksplisit operator yang mengikat. Kosong = model pilihan user
  // di tab Pengaturan Model diterima (termasuk mode publik), dengan plafon
  // token/panggilan harian + rate limit sebagai perlindungan biaya.
  return getExplicitAllowlistForProvider(providerId, env);
}

export type ProviderModelPolicyEnv = Pick<
  ServerEnv,
  | 'host'
  | 'geminiModelAllowlist'
  | 'openrouterModelAllowlist'
  | 'nousModelAllowlist'
>;

export function getProviderModelPolicy(
  providerId: ProviderId,
  env: ProviderModelPolicyEnv = getEnv()
): ModelPolicyConfig {
  if (providerId === 'mock') {
    return {
      restricted: false,
      explicit: false,
      allowlist: [],
      allowFreeModels: true,
    };
  }
  if (providerId === 'claude-login') {
    // Hanya model yang benar-benar jalan lewat bridge lokal per model.
    return {
      restricted: true,
      explicit: true,
      allowlist: CLAUDE_LOGIN_MODELS.map((m) => m.id),
      allowFreeModels: false,
    };
  }
  if (providerId === 'cloudflare') {
    // Hanya model gambar Workers AI yang adapter-nya benar-benar didukung.
    return {
      restricted: true,
      explicit: true,
      allowlist: CLOUDFLARE_IMAGE_MODELS.map((m) => m.id),
      allowFreeModels: false,
    };
  }

  const explicit = getExplicitAllowlistForProvider(providerId, env);
  if (explicit.length > 0) {
    return {
      restricted: true,
      explicit: true,
      allowlist: explicit,
      allowFreeModels: false,
    };
  }

  // Allowlist env kosong: tidak dibatasi, di loopback maupun mode publik.
  // Model berbayar pilihan user diterima; plafon token/biaya tetap di server
  // (SERVER_MAX_TOKENS_CAP, DAILY_CALL_CAP, DAILY_TOKEN_CAP, rate limit).
  return {
    restricted: false,
    explicit: false,
    allowlist: [],
    allowFreeModels: true,
  };
}

export function isModelAllowedByServer(
  providerId: ProviderId,
  model: string,
  env: ProviderModelPolicyEnv = getEnv()
): { allowed: boolean; allowlist: string[] } {
  const policy = getProviderModelPolicy(providerId, env);
  const catalogFree = catalogFreeModels.get(providerId);
  const res = evaluateModelPolicy(
    policy,
    providerId,
    model,
    catalogFree ? Array.from(catalogFree) : undefined
  );
  return { allowed: res.allowed, allowlist: res.allowlist };
}

function parsePositiveInt(raw: string | undefined, fallback: number): number {
  if (!raw) return fallback;
  const parsed = Number.parseInt(raw, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

export function parseTrustProxy(raw: string | undefined): boolean | number {
  const trimmed = (raw ?? '').trim().toLowerCase();
  if (!trimmed || trimmed === 'false' || trimmed === '0') {
    return false;
  }
  if (trimmed === 'true') {
    return true;
  }
  const num = Number.parseInt(trimmed, 10);
  if (Number.isFinite(num) && num > 0) {
    return num;
  }
  return false;
}

export function isProdMode(
  nodeEnv = process.env.NODE_ENV ?? 'development',
  argv: readonly string[] = process.argv
): boolean {
  return nodeEnv.trim().toLowerCase() === 'production' || argv.includes('--prod');
}

export function getEnv(): ServerEnv {
  const nodeEnv = (process.env.NODE_ENV ?? 'development').trim() || 'development';
  const geminiModelAllowlist = parseCsvEnv(process.env.GEMINI_MODEL_ALLOWLIST);
  const openrouterModelAllowlist = parseCsvEnv(process.env.OPENROUTER_MODEL_ALLOWLIST);
  const nousModelAllowlist = parseCsvEnv(process.env.NOUS_MODEL_ALLOWLIST);
  const rawMaxTokensCap = parsePositiveInt(
    process.env.SERVER_MAX_TOKENS_CAP,
    MAX_TOKENS_LIMIT
  );

  const rawOpenRouterBaseUrl = (process.env.OPENROUTER_BASE_URL ?? '').trim();
  const validatedOpenRouterBaseUrl = getValidatedOpenRouterBaseUrl(
    rawOpenRouterBaseUrl || 'https://openrouter.ai/api/v1'
  );
  // Kunci dari layar Koneksi (file server-side) dipakai bila env kosong.
  // Khusus OpenRouter: kunci user sendiri menang atas placeholder proxy
  // vault dan diarahkan ke endpoint resmi, supaya kunci yang dites/dipakai
  // benar-benar kunci user, bukan kunci vault di balik proxy lokal.
  const storedOpenRouterKey = getStoredProviderKey('openrouter');
  const envOpenRouterKey = (process.env.OPENROUTER_API_KEY ?? '').trim();
  const useStoredOpenRouter = storedOpenRouterKey.length > 0;
  // Provider yang diputus dari app: kunci env/proxy maupun kunci app tidak
  // dipakai sama sekali sampai disambungkan ulang. Kunci server aslinya
  // tidak dihapus/diubah, hanya ditimpa penanda nonaktif server-side.
  const keyUnlessDisabled = (id: ConnectableProviderId, key: string): string =>
    isProviderDisabled(id) ? '' : key;
  // Proxy vault Gemini lokal: bila GEMINI_BASE_URL menunjuk proxy lokal yang
  // sah, kunci env adalah placeholder dan kunci app tersimpan TIDAK dipakai,
  // supaya panggilan benar-benar lewat vault. Tanpa base URL, perilaku lama:
  // kunci app menang atas env.
  const geminiBaseUrl = getValidatedGeminiBaseUrl(process.env.GEMINI_BASE_URL ?? '');
  const envGeminiKey = (process.env.GEMINI_API_KEY ?? '').trim();
  return {
    host: (process.env.HOST ?? '').trim() || '127.0.0.1',
    port: parsePositiveInt(process.env.PORT, 3000),
    geminiApiKey: keyUnlessDisabled(
      'gemini',
      geminiBaseUrl ? envGeminiKey : getStoredProviderKey('gemini') || envGeminiKey
    ),
    geminiBaseUrl,
    cloudflareBaseUrl: getValidatedCloudflareBaseUrl(process.env.CLOUDFLARE_BASE_URL ?? ''),
    cloudflareAccountId: (process.env.CLOUDFLARE_ACCOUNT_ID ?? '').trim(),
    openrouterApiKey: keyUnlessDisabled(
      'openrouter',
      useStoredOpenRouter ? storedOpenRouterKey : envOpenRouterKey
    ),
    openrouterBaseUrl: useStoredOpenRouter
      ? 'https://openrouter.ai/api/v1'
      : validatedOpenRouterBaseUrl,
    nousApiKey: keyUnlessDisabled(
      'nous',
      getStoredProviderKey('nous') || (process.env.NOUS_API_KEY ?? '').trim()
    ),
    nousOauthClientId: (process.env.NOUS_OAUTH_CLIENT_ID ?? '').trim() || 'hermes-cli',
    enableNousOAuth: (process.env.ENABLE_NOUS_OAUTH ?? '').trim().toLowerCase() === 'true',
    customApiKey: (process.env.CUSTOM_API_KEY ?? '').trim(),
    customBaseUrlAllowlist: parseCustomBaseUrlAllowlist(
      process.env.CUSTOM_BASE_URL_ALLOWLIST
    ),
    elevenlabsApiKey: keyUnlessDisabled(
      'elevenlabs',
      getStoredProviderKey('elevenlabs') ||
        (process.env.ELEVENLABS_API_KEY ?? '').trim()
    ),
    rateLimitPerMin: parsePositiveInt(process.env.RATE_LIMIT_PER_MIN, 20),
    strictRateLimitPerMin: parsePositiveInt(process.env.STRICT_RATE_LIMIT_PER_MIN, 6),
    storageRateLimitPerMin: parsePositiveInt(process.env.STORAGE_RATE_LIMIT_PER_MIN, 600),
    dailyCallCap: parsePositiveInt(process.env.DAILY_CALL_CAP, 300),
    dailyTokenCap: parsePositiveInt(process.env.DAILY_TOKEN_CAP, 2_000_000),
    serverMaxTokensCap: Math.min(MAX_TOKENS_LIMIT, rawMaxTokensCap),
    bodyLimitMb: parsePositiveInt(process.env.BODY_LIMIT_MB, 10),
    nodeEnv,
    isProd: isProdMode(nodeEnv, process.argv),
    trustProxy: parseTrustProxy(process.env.TRUST_PROXY),
    geminiModelAllowlist,
    openrouterModelAllowlist,
    nousModelAllowlist,
    autoFreeFallback: (process.env.AUTO_FREE_FALLBACK ?? '').trim().toLowerCase() !== 'false',
    apiAccessToken: (process.env.API_ACCESS_TOKEN ?? '').trim(),
    allowedHosts: parseCsvEnv(process.env.ALLOWED_HOSTS).map((h) => h.toLowerCase()),
    allowedOrigins: parseCsvEnv(process.env.ALLOWED_ORIGINS).map((o) =>
      o.toLowerCase().replace(/\/+$/, '')
    ),
    allowUnauthenticatedNetwork:
      (process.env.ALLOW_UNAUTHENTICATED_NETWORK ?? '').trim().toLowerCase() === 'true',
  };
}

/** Kunci provider dari environment/proxy vault server ada (nilai tidak ikut). */
export function hasServerProviderKey(id: ConnectableProviderId): boolean {
  const envKey =
    id === 'openrouter'
      ? (process.env.OPENROUTER_API_KEY ?? '').trim()
      : id === 'gemini'
        ? (process.env.GEMINI_API_KEY ?? '').trim()
        : id === 'elevenlabs'
          ? (process.env.ELEVENLABS_API_KEY ?? '').trim()
          : (process.env.NOUS_API_KEY ?? '').trim();
  return envKey.length > 0 && envKey !== 'MY_GEMINI_API_KEY';
}

/**
 * Sumber koneksi provider untuk layar Koneksi: 'app' = kunci dipasang user
 * lewat app, 'server' = dari environment/proxy vault server, 'disabled' =
 * diputus dari app (penanda nonaktif menimpa kunci server, kunci aslinya
 * tidak dihapus), 'none' = belum terhubung. Nilai kunci tidak pernah ikut.
 */
export function providerConnectionSource(
  id: ConnectableProviderId
): 'app' | 'server' | 'none' | 'disabled' {
  if (isProviderDisabled(id)) return 'disabled';
  // Proxy vault lokal aktif: sumbernya server, bukan kunci app tersimpan.
  if (id === 'gemini' && getValidatedGeminiBaseUrl(process.env.GEMINI_BASE_URL ?? '')) {
    return hasServerProviderKey(id) ? 'server' : 'none';
  }
  const stored = getStoredProviderKey(id);
  if (stored) return 'app';
  if (hasServerProviderKey(id)) return 'server';
  return 'none';
}
