import { useCallback, useEffect, useState } from 'react';
import {
  CATALOG_PROVIDER_IDS,
  type CatalogProviderId,
} from '../../../shared/constants';
import type {
  NousDeviceStartResponse,
  NousOAuthStatusResponse,
  ProviderModelsResponse,
  ProvidersStatusResponse,
} from '../../../shared/api';
import type {
  AgentId,
  AgentModelConfig,
  AgentResult,
  ProviderId,
} from '../../../shared/schemas';
import {
  connectProvider,
  disconnectNousOAuth,
  disconnectProvider,
  reconnectProvider,
  testElevenLabs,
  getNousOAuthStatus,
  getProviderModels,
  getProviderStatus,
  pollNousDeviceAuth,
  startNousDeviceAuth,
  testAgent,
  testProvider,
} from '../../api/client';
import { label } from '../../config/labels';
import { defaultModelForProvider } from '../../state/defaults';
import {
  attachWindowFocusStatusRefresh,
  checkConfigAgainstServerPolicy,
  invalidateProviderStatusCache,
  subscribeProviderStatusCache,
} from '../../state/modelPolicyGuard';
import { useStore } from '../../state/store';
import { isCatalogProvider } from './taskModel';

/**
 * Seluruh logika Pengaturan Model dua layar (Koneksi + Model): status
 * provider, hubungkan/putuskan kunci, katalog belakang layar, tes per
 * model saat diganti, OAuth Nous. Tanpa atur borongan.
 */
export function useModelSettings() {
  const { state, dispatch } = useStore();
  const [statusData, setStatusData] = useState<ProvidersStatusResponse | null>(null);
  const [loadingStatus, setLoadingStatus] = useState(false);
  const [statusError, setStatusError] = useState<string | null>(null);
  const [providerTestMsg, setProviderTestMsg] = useState<Record<string, string>>({});
  const [testingProviderId, setTestingProviderId] = useState<ProviderId | null>(null);
  const [testingAgentId, setTestingAgentId] = useState<AgentId | null>(null);
  const [agentTestResults, setAgentTestResults] = useState<
    Partial<Record<AgentId, AgentResult>>
  >({});
  const [agentTestErrors, setAgentTestErrors] = useState<
    Partial<Record<AgentId, string>>
  >({});
  const [nousOAuth, setNousOAuth] = useState<NousOAuthStatusResponse | null>(null);
  const [nousFlow, setNousFlow] = useState<NousDeviceStartResponse | null>(null);
  const [nousStarting, setNousStarting] = useState(false);
  const [nousPollMsg, setNousPollMsg] = useState<string | null>(null);
  const [nousCopied, setNousCopied] = useState(false);
  const [providerCatalogs, setProviderCatalogs] = useState<
    Partial<Record<CatalogProviderId, ProviderModelsResponse>>
  >({});
  const [loadingCatalog, setLoadingCatalog] = useState<
    Partial<Record<CatalogProviderId, boolean>>
  >({});
  const [catalogMsg, setCatalogMsg] = useState<
    Partial<Record<CatalogProviderId, string>>
  >({});

  const [connectionMsg, setConnectionMsg] = useState<Record<string, string>>({});
  const [connectionBusyId, setConnectionBusyId] = useState<string | null>(null);
  const [modelTests, setModelTests] = useState<
    Record<
      string,
      {
        state: 'testing' | 'ok' | 'fail';
        providerId: string;
        model: string;
        message: string;
      }
    >
  >({});

  const loadProviderCatalog = useCallback(
    async (pid: CatalogProviderId): Promise<ProviderModelsResponse | null> => {
      setLoadingCatalog((prev) => ({ ...prev, [pid]: true }));
      try {
        const res = await getProviderModels(pid);
        const models = Array.isArray(res?.models) ? res.models : [];
        const normalized: ProviderModelsResponse = { ...res, models };
        setProviderCatalogs((prev) => ({ ...prev, [pid]: normalized }));
        const freeCount = models.filter((m) => m.isFree).length;
        setCatalogMsg((prev) => ({
          ...prev,
          [pid]: `${freeCount} model gratis dari ${models.length} total model aktif dimuat.`,
        }));
        return normalized;
      } catch (err) {
        setCatalogMsg((prev) => ({
          ...prev,
          [pid]:
            err instanceof Error
              ? `Gagal memuat katalog model: ${err.message}`
              : 'Gagal memuat katalog model.',
        }));
        return null;
      } finally {
        setLoadingCatalog((prev) => ({ ...prev, [pid]: false }));
      }
    },
    []
  );

  const fetchStatus = useCallback(
    async (withCatalogs = false) => {
      setLoadingStatus(true);
      setStatusError(null);
      invalidateProviderStatusCache();
      try {
        const res = await getProviderStatus();
        setStatusData(res);
        if (res.nousOAuthEnabled !== false) {
          const oauthRes = await getNousOAuthStatus().catch(() => null);
          if (oauthRes) setNousOAuth(oauthRes);
        } else {
          setNousOAuth(null);
        }
        if (withCatalogs) {
          for (const cid of CATALOG_PROVIDER_IDS) {
            if (res.providers.some((p) => p.id === cid && p.available)) {
              void loadProviderCatalog(cid);
            }
          }
        }
      } catch (err) {
        setStatusError(
          err instanceof Error ? err.message : 'Gagal memuat status provider dari server.'
        );
      } finally {
        setLoadingStatus(false);
      }
    },
    [loadProviderCatalog]
  );

  useEffect(() => {
    void fetchStatus(true);
  }, [fetchStatus]);

  useEffect(() => {
    const unsub = subscribeProviderStatusCache((next) => setStatusData(next));
    const unfocus = attachWindowFocusStatusRefresh();
    return () => {
      unsub();
      unfocus();
    };
  }, []);

  useEffect(() => {
    if (!nousFlow) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const waitMs = Math.max(5000, nousFlow.interval * 1000);
    const schedulePoll = (delayMs: number) => {
      timer = setTimeout(async () => {
        if (cancelled) return;
        try {
          const res = await pollNousDeviceAuth(nousFlow.flowId);
          if (cancelled) return;
          if (!res || typeof res !== 'object') {
            throw new Error('Respons status OAuth Nous tidak valid.');
          }
          if (res.status === 'connected') {
            setNousFlow(null);
            setNousPollMsg(res.message || 'Akun Nous Portal berhasil terhubung via OAuth.');
            void fetchStatus(true);
            return;
          }
          if (res.status === 'expired' || res.status === 'denied') {
            setNousFlow(null);
            setNousPollMsg(res.message || 'Sesi OAuth Nous Portal berakhir.');
            return;
          }
          setNousPollMsg(res.message || 'Menunggu persetujuan di Nous Portal...');
          schedulePoll(Math.max(5000, (res.interval ?? nousFlow.interval) * 1000));
        } catch (err) {
          if (cancelled) return;
          setNousPollMsg(
            err instanceof Error
              ? `Kendala sementara memeriksa OAuth: ${err.message}`
              : 'Kendala memeriksa status OAuth.'
          );
          schedulePoll(waitMs);
        }
      }, delayMs);
    };
    schedulePoll(waitMs);
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, [nousFlow, fetchStatus]);

  const handleStartNousOAuth = async () => {
    setNousStarting(true);
    setNousPollMsg(null);
    setNousCopied(false);
    try {
      const started = await startNousDeviceAuth();
      setNousFlow(started);
      setNousPollMsg('Buka tautan login Nous Portal dan masukkan/setujui kode di atas.');
    } catch (err) {
      setNousPollMsg(
        err instanceof Error ? `Gagal memulai OAuth: ${err.message}` : 'Gagal memulai OAuth Nous.'
      );
    } finally {
      setNousStarting(false);
    }
  };

  const handleDisconnectNous = async () => {
    try {
      const next = await disconnectNousOAuth();
      setNousOAuth(next);
      setNousFlow(null);
      setProviderCatalogs((prev) => {
        const copy = { ...prev };
        delete copy.nous;
        return copy;
      });
      setNousPollMsg('Sesi OAuth Nous Portal diputuskan.');
      void fetchStatus();
    } catch (err) {
      setNousPollMsg(
        err instanceof Error ? `Gagal memutus sesi: ${err.message}` : 'Gagal memutus sesi.'
      );
    }
  };

  const handleTestProvider = async (providerId: ProviderId, modelOverride?: string) => {
    setTestingProviderId(providerId);
    const matchingCfg = state.modelConfigs.find(
      (c) => c.providerId === providerId && c.model.trim()
    );
    const model = modelOverride?.trim() || matchingCfg?.model.trim() || defaultModelForProvider(providerId);
    try {
      const res = await testProvider({ providerId, model });
      const msgText =
        res && typeof res.message === 'string' && res.message.length > 0
          ? res.message
          : `Koneksi ${label(providerId)} berhasil.`;
      const latencyText =
        res && typeof res.latencyMs === 'number' && Number.isFinite(res.latencyMs)
          ? ` (${Math.round(res.latencyMs)} ms)`
          : '';
      setProviderTestMsg((prev) => ({ ...prev, [providerId]: `${msgText}${latencyText}` }));
      void fetchStatus();
    } catch (err) {
      setProviderTestMsg((prev) => ({
        ...prev,
        [providerId]:
          err instanceof Error
            ? `Tes Koneksi gagal untuk model ${model}: ${err.message}`
            : `Tes Koneksi gagal untuk model ${model}.`,
      }));
      void fetchStatus();
    } finally {
      setTestingProviderId(null);
    }
  };

  const handleTestAgent = async (cfg: AgentModelConfig) => {
    setTestingAgentId(cfg.agentId);
    setAgentTestErrors((prev) => ({ ...prev, [cfg.agentId]: undefined }));
    try {
      const catalogFreeMap: Partial<Record<ProviderId, string[]>> = {};
      for (const cid of CATALOG_PROVIDER_IDS) {
        const list = providerCatalogs[cid]?.models;
        if (list) catalogFreeMap[cid] = list.filter((m) => m.isFree).map((m) => m.id);
      }
      const guard = await checkConfigAgainstServerPolicy(cfg, catalogFreeMap);
      if (!guard.ok) {
        setAgentTestErrors((prev) => ({ ...prev, [cfg.agentId]: guard.message }));
        return;
      }
      const result = await testAgent({
        agentId: cfg.agentId,
        mode: 'default',
        profile: state.profile,
        knowledge: state.knowledge,
        config: cfg,
      });
      if (!result || typeof result !== 'object') {
        throw new Error('Respons hasil tes agent dari server tidak valid.');
      }
      setAgentTestResults((prev) => ({ ...prev, [cfg.agentId]: result }));
      void fetchStatus();
    } catch (err) {
      setAgentTestErrors((prev) => ({
        ...prev,
        [cfg.agentId]: err instanceof Error ? err.message : 'Tes agent gagal.',
      }));
    } finally {
      setTestingAgentId(null);
    }
  };


  const handleConnectProvider = async (providerId: string, apiKey: string) => {
    setConnectionBusyId(providerId);
    try {
      const res = await connectProvider(providerId, apiKey);
      setConnectionMsg((prev) => ({
        ...prev,
        [providerId]: `Terhubung ✓ ${res.message} (${Math.round(res.latencyMs)} ms)`,
      }));
      await fetchStatus(true);
      return true;
    } catch (err) {
      setConnectionMsg((prev) => ({
        ...prev,
        [providerId]:
          err instanceof Error
            ? `Gagal menghubungkan: ${err.message}`
            : 'Gagal menghubungkan.',
      }));
      await fetchStatus();
      return false;
    } finally {
      setConnectionBusyId(null);
    }
  };

  const handleDisconnectProvider = async (providerId: string) => {
    setConnectionBusyId(providerId);
    try {
      const res = await disconnectProvider(providerId);
      setConnectionMsg((prev) => ({ ...prev, [providerId]: res.message }));
    } catch (err) {
      setConnectionMsg((prev) => ({
        ...prev,
        [providerId]: err instanceof Error ? err.message : 'Gagal memutus koneksi.',
      }));
    } finally {
      setConnectionBusyId(null);
      void fetchStatus(true);
    }
  };

  /** Sambungkan ulang koneksi server yang diputus dari app. */
  const handleReconnectProvider = async (providerId: string) => {
    setConnectionBusyId(providerId);
    try {
      const res = await reconnectProvider(providerId);
      setConnectionMsg((prev) => ({
        ...prev,
        [providerId]: `Terhubung lagi ✓ ${res.message} (${Math.round(res.latencyMs)} ms)`,
      }));
    } catch (err) {
      setConnectionMsg((prev) => ({
        ...prev,
        [providerId]:
          err instanceof Error
            ? `Gagal menyambungkan ulang: ${err.message}`
            : 'Gagal menyambungkan ulang.',
      }));
    } finally {
      setConnectionBusyId(null);
      void fetchStatus(true);
    }
  };

  /** Tes koneksi satu provider dari layar Koneksi (model yang sedang dipakai). */
  const handleTestConnection = async (providerId: string) => {
    if (providerId === 'elevenlabs') {
      setConnectionBusyId(providerId);
      try {
        const res = await testElevenLabs();
        setConnectionMsg((prev) => ({
          ...prev,
          [providerId]: `${res.message} (${Math.round(res.latencyMs)} ms)`,
        }));
      } catch (err) {
        setConnectionMsg((prev) => ({
          ...prev,
          [providerId]:
            err instanceof Error ? `Tes gagal: ${err.message}` : 'Tes gagal.',
        }));
      } finally {
        setConnectionBusyId(null);
        void fetchStatus();
      }
      return;
    }
    await handleTestProvider(providerId as ProviderId);
    setConnectionMsg((prev) => ({
      ...prev,
      [providerId]: providerTestMsg[providerId] ?? prev[providerId] ?? '',
    }));
  };

  /**
   * Setiap ganti model langsung dites satu-satu saat itu juga.
   * Model teks: panggilan ringan ke model persis itu.
   * Model gambar/video/audio: tidak generate (berbayar) — cek koneksi
   * provider + keberadaan di katalog, dinyatakan jujur.
   */
  const testPickedModel = async (args: {
    taskKey: string;
    providerId: string;
    model: string;
    kind: 'text' | 'media' | 'elevenlabs';
    customBaseUrl?: string;
  }) => {
    const { taskKey, providerId, model, kind } = args;
    const trimmed = model.trim();
    if (!trimmed) return;
    setModelTests((prev) => ({
      ...prev,
      [taskKey]: {
        state: 'testing',
        providerId,
        model: trimmed,
        message: `Mengetes model ${trimmed}…`,
      },
    }));
    const done = (state: 'ok' | 'fail', message: string) =>
      setModelTests((prev) => ({
        ...prev,
        [taskKey]: { state, providerId, model: trimmed, message },
      }));
    try {
      if (providerId === 'mock') {
        done('ok', `Model ${trimmed}: Mock simulasi siap, tanpa panggilan jaringan.`);
        return;
      }
      if (kind === 'elevenlabs' || providerId === 'elevenlabs') {
        const res = await testElevenLabs();
        done(
          'ok',
          `Koneksi ElevenLabs berhasil (${Math.round(res.latencyMs)} ms). Model ${trimmed} tidak dites generate audio.`
        );
        return;
      }
      if (kind === 'media') {
        if (providerId === 'cloudflare') {
          const res = await testProvider({ providerId: 'cloudflare', model: trimmed });
          done(
            'ok',
            `Model ${trimmed} terhubung (${Math.round(res.latencyMs)} ms): ${res.message}`
          );
          void fetchStatus();
          return;
        }
        const info = statusData?.providers.find((p) => p.id === providerId);
        if (info && !info.available) {
          done('fail', `Model ${trimmed} gagal: provider ${label(providerId)} belum terhubung.`);
          return;
        }
        const catalog = isCatalogProvider(providerId)
          ? providerCatalogs[providerId]?.models
          : undefined;
        if (catalog && catalog.length > 0 && !catalog.some((m) => m.id === trimmed)) {
          done('fail', `Model ${trimmed} tidak ada di katalog ${label(providerId)}.`);
          return;
        }
        done(
          'ok',
          `Provider ${label(providerId)} terhubung${catalog ? ` dan model ${trimmed} ada di katalog` : ''}. Model media tidak dites generate (berbayar).`
        );
        return;
      }
      const res = await testProvider({
        providerId: providerId as ProviderId,
        model: trimmed,
        ...(args.customBaseUrl ? { customBaseUrl: args.customBaseUrl } : {}),
      });
      done(
        'ok',
        `Model ${trimmed} berhasil dites (${Math.round(res.latencyMs)} ms): ${res.message}`
      );
      void fetchStatus();
    } catch (err) {
      done(
        'fail',
        `Model ${trimmed} gagal dites: ${err instanceof Error ? err.message : 'tidak diketahui'}`
      );
    }
  };

  const catalogEntryFor = (providerId: string, modelId: string) =>
    isCatalogProvider(providerId)
      ? providerCatalogs[providerId]?.models.find((m) => m.id === modelId)
      : undefined;

  const scriptCfg = state.modelConfigs.find((c) => c.agentId === 'scriptwriter');
  const complianceCfg = state.modelConfigs.find((c) => c.agentId === 'compliance');
  const sameCheckerAndWriter = Boolean(
    scriptCfg &&
      complianceCfg &&
      scriptCfg.providerId !== 'mock' &&
      scriptCfg.providerId === complianceCfg.providerId &&
      scriptCfg.model === complianceCfg.model &&
      scriptCfg.temperature === complianceCfg.temperature
  );

  return {
    state,
    dispatch,
    statusData,
    loadingStatus,
    statusError,
    providerTestMsg,
    testingProviderId,
    testingAgentId,
    agentTestResults,
    agentTestErrors,
    nousOAuth,
    nousFlow,
    nousStarting,
    nousPollMsg,
    nousCopied,
    setNousCopied,
    setNousFlow,
    setNousPollMsg,
    providerCatalogs,
    loadingCatalog,
    catalogMsg,
    loadProviderCatalog,
    fetchStatus,
    handleStartNousOAuth,
    handleDisconnectNous,
    handleTestProvider,
    handleTestAgent,
    connectionMsg,
    connectionBusyId,
    handleConnectProvider,
    handleDisconnectProvider,
    handleReconnectProvider,
    handleTestConnection,
    modelTests,
    testPickedModel,
    catalogEntryFor,
    sameCheckerAndWriter,
  };
}

export type ModelSettingsController = ReturnType<typeof useModelSettings>;
