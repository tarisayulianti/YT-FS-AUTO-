import type {
  ProviderModelItem,
  ProvidersStatusResponse,
} from '../../shared/api';
import { validateAgentConfigAgainstPolicy } from '../../shared/modelPolicy';
import type { AgentId, AgentModelConfig, ProviderId } from '../../shared/schemas';
import { label } from '../config/labels';
import { apiAuthHeaders } from '../api/authToken';

export const PROVIDER_STATUS_STALE_MS = 60_000;

let cachedStatus: ProvidersStatusResponse | null = null;
let cachedAtMs = 0;
let cachedFreeCatalog: Partial<Record<ProviderId, string[]>> = {};
let inflightStatusPromise: Promise<ProvidersStatusResponse | null> | null = null;
const statusListeners = new Set<(status: ProvidersStatusResponse) => void>();

export function subscribeProviderStatusCache(
  listener: (status: ProvidersStatusResponse) => void
): () => void {
  statusListeners.add(listener);
  return () => {
    statusListeners.delete(listener);
  };
}

export function setCachedProviderStatus(
  status: ProvidersStatusResponse,
  nowMs = Date.now()
): void {
  if (status && Array.isArray(status.providers)) {
    cachedStatus = status;
    cachedAtMs = nowMs;
    for (const listener of statusListeners) {
      try {
        listener(status);
      } catch {
        // Abaikan error listener UI
      }
    }
  }
}

export function getCachedProviderStatus(): ProvidersStatusResponse | null {
  return cachedStatus;
}

export function invalidateProviderStatusCache(): void {
  cachedStatus = null;
  cachedAtMs = 0;
  cachedFreeCatalog = {};
}

export function isProviderStatusCacheStale(
  maxAgeMs = PROVIDER_STATUS_STALE_MS,
  nowMs = Date.now()
): boolean {
  if (!cachedStatus) return true;
  return nowMs - cachedAtMs > maxAgeMs;
}

export function recordClientCatalogFreeModels(
  providerId: ProviderId,
  models: Array<ProviderModelItem | string>
): void {
  const freeIds = models
    .map((m) => (typeof m === 'string' ? m : m.isFree ? m.id : null))
    .filter((id): id is string => Boolean(id && id.trim().length > 0));
  cachedFreeCatalog = {
    ...cachedFreeCatalog,
    [providerId]: Array.from(new Set(freeIds)),
  };
}

export function getClientCatalogFreeModels(
  providerId: ProviderId
): string[] | undefined {
  return cachedFreeCatalog[providerId];
}

export function clearProviderStatusCacheForTests(): void {
  cachedStatus = null;
  cachedAtMs = 0;
  cachedFreeCatalog = {};
  inflightStatusPromise = null;
  statusListeners.clear();
}

export async function ensureProviderStatus(
  forceRefresh = false
): Promise<ProvidersStatusResponse | null> {
  if (!forceRefresh && cachedStatus) {
    return cachedStatus;
  }
  if (!forceRefresh && inflightStatusPromise) {
    return inflightStatusPromise;
  }
  if (forceRefresh) {
    cachedFreeCatalog = {};
  }

  const execute = async (): Promise<ProvidersStatusResponse | null> => {
    try {
      const response = await fetch('/api/providers/status', {
        method: 'GET',
        headers: apiAuthHeaders(),
      });
      if (!response || !response.ok) return cachedStatus;
      const body = (await response.json()) as Partial<ProvidersStatusResponse> | null;
      if (body && Array.isArray(body.providers)) {
        const normalized = body as ProvidersStatusResponse;
        setCachedProviderStatus(normalized);
        return normalized;
      }
      return cachedStatus;
    } catch {
      return cachedStatus;
    }
  };

  const requestPromise = execute().finally(() => {
    if (inflightStatusPromise === requestPromise) {
      inflightStatusPromise = null;
    }
  });

  inflightStatusPromise = requestPromise;
  return requestPromise;
}

export async function refreshProviderStatusIfStale(
  maxAgeMs = PROVIDER_STATUS_STALE_MS,
  nowMs = Date.now()
): Promise<ProvidersStatusResponse | null> {
  if (isProviderStatusCacheStale(maxAgeMs, nowMs)) {
    return ensureProviderStatus(true);
  }
  return cachedStatus;
}

export async function refreshProviderStatusAfterAllowlistError(): Promise<ProvidersStatusResponse | null> {
  invalidateProviderStatusCache();
  return ensureProviderStatus(true);
}

export function attachWindowFocusStatusRefresh(
  win: Pick<Window, 'addEventListener' | 'removeEventListener'> | undefined = typeof window !==
  'undefined'
    ? window
    : undefined,
  maxAgeMs = PROVIDER_STATUS_STALE_MS
): () => void {
  if (!win || typeof win.addEventListener !== 'function') {
    return () => {};
  }
  const handleFocus = () => {
    void refreshProviderStatusIfStale(maxAgeMs);
  };
  win.addEventListener('focus', handleFocus);
  return () => {
    win.removeEventListener('focus', handleFocus);
  };
}

export async function checkConfigAgainstServerPolicy(
  config: Pick<AgentModelConfig, 'agentId' | 'providerId' | 'model' | 'fallbackModels'>,
  catalogFreeMap?: Partial<Record<ProviderId, string[]>>
): Promise<{ ok: true } | { ok: false; model: string; allowlist: string[]; message: string }> {
  if (config.providerId === 'mock') {
    return { ok: true };
  }
  const status = await ensureProviderStatus();
  const providerInfo = status?.providers.find((p) => p.id === config.providerId);
  if (!providerInfo?.modelPolicy) {
    return { ok: true };
  }

  const freeIds = catalogFreeMap?.[config.providerId] ?? cachedFreeCatalog[config.providerId];
  const check = validateAgentConfigAgainstPolicy(config, providerInfo.modelPolicy, freeIds);
  if (check.ok) {
    return { ok: true };
  }

  const allowedText =
    check.allowlist.length > 0
      ? check.allowlist.join(', ')
      : providerInfo.modelPolicy.allowFreeModels
      ? 'model gratis (:free / free/*) atau allowlist server'
      : 'tidak ada';
  return {
    ok: false,
    model: check.model,
    allowlist: check.allowlist,
    message: `Model ini akan ditolak server pada konfigurasi sekarang (${label(config.agentId)}: "${check.model}"). Model diizinkan: ${allowedText}.`,
  };
}

export async function checkPipelineConfigsAgainstServerPolicy(
  configs: AgentModelConfig[],
  agentIds: AgentId[],
  catalogFreeMap?: Partial<Record<ProviderId, string[]>>
): Promise<
  | { ok: true }
  | { ok: false; agentId: AgentId; model: string; allowlist: string[]; message: string }
> {
  const status = await ensureProviderStatus();
  if (!status) return { ok: true };

  for (const agentId of agentIds) {
    const cfg = configs.find((c) => c.agentId === agentId);
    if (!cfg || cfg.providerId === 'mock') continue;
    const providerInfo = status.providers.find((p) => p.id === cfg.providerId);
    if (!providerInfo?.modelPolicy) continue;
    const freeIds = catalogFreeMap?.[cfg.providerId] ?? cachedFreeCatalog[cfg.providerId];
    const check = validateAgentConfigAgainstPolicy(cfg, providerInfo.modelPolicy, freeIds);
    if (!check.ok) {
      const allowedText =
        check.allowlist.length > 0
          ? check.allowlist.join(', ')
          : providerInfo.modelPolicy.allowFreeModels
          ? 'model gratis (:free / free/*) atau allowlist server'
          : 'tidak ada';
      return {
        ok: false,
        agentId,
        model: check.model,
        allowlist: check.allowlist,
        message: `Model "${check.model}" pada ${label(agentId)} akan ditolak server pada konfigurasi sekarang. Model diizinkan: ${allowedText}.`,
      };
    }
  }
  return { ok: true };
}
