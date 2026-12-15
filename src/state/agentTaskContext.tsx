import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import type {
  AgentRunRequest,
  StyleAnalyzeRequest,
  StyleAnalyzeResponse,
} from '../../shared/api';
import type { AgentResult, StyleProfile, StyleReference } from '../../shared/schemas';
import type { AuditVideoItem } from '../../shared/agentInputs';
import { analyzeStyle, runAgent } from '../api/client';
import {
  attachWindowFocusStatusRefresh,
  checkConfigAgainstServerPolicy,
} from './modelPolicyGuard';
import { currentProfileLabel, type ScreenId, useStore } from './store';
import {
  analystGateViolation,
  styleAnalystGateViolation,
  type AnalystGateFacts,
  type AnalystOutput,
  type StyleAnalystOutput,
} from '../../shared/agentSchemas';
import { PROVIDER_CAPABILITIES } from '../../shared/constants';

export type AgentTaskKind = 'ideas' | 'audit' | 'analytics' | 'style_analysis';

export interface AgentTaskState {
  kind: AgentTaskKind;
  label: string;
  screen: ScreenId;
  status: 'idle' | 'running' | 'completed' | 'failed' | 'cancelled';
  startedAt?: string;
  finishedAt?: string;
  error?: string;
  statusMessage?: string;
  lastResult?: AgentResult | StyleAnalyzeResponse;
  referenceId?: string;
}

export type TaskStartResult =
  | { started: true }
  | { started: false; reason: 'duplicate' | 'policy_blocked' | 'failed'; message?: string };

const TASK_META: Record<AgentTaskKind, { label: string; screen: ScreenId; cancelMsg: string }> = {
  ideas: {
    label: 'Riset Ide',
    screen: 'ideas',
    cancelMsg: 'Permintaan riset ide dibatalkan oleh pengguna.',
  },
  audit: {
    label: 'Audit Konten',
    screen: 'audit',
    cancelMsg: 'Permintaan audit konten dibatalkan oleh pengguna.',
  },
  analytics: {
    label: 'Analitik Performa',
    screen: 'analytics',
    cancelMsg: 'Permintaan analisis performa dibatalkan oleh pengguna.',
  },
  style_analysis: {
    label: 'Analisis Referensi Gaya',
    screen: 'style',
    cancelMsg: 'Analisis gaya dibatalkan oleh pengguna.',
  },
};

function createInitialTasks(): Record<AgentTaskKind, AgentTaskState> {
  return {
    ideas: { kind: 'ideas', label: TASK_META.ideas.label, screen: 'ideas', status: 'idle' },
    audit: { kind: 'audit', label: TASK_META.audit.label, screen: 'audit', status: 'idle' },
    analytics: {
      kind: 'analytics',
      label: TASK_META.analytics.label,
      screen: 'analytics',
      status: 'idle',
    },
    style_analysis: {
      kind: 'style_analysis',
      label: TASK_META.style_analysis.label,
      screen: 'style',
      status: 'idle',
    },
  };
}

export interface AgentTaskContextValue {
  tasks: Record<AgentTaskKind, AgentTaskState>;
  runningTasks: AgentTaskState[];
  startIdeasTask: (payload: AgentRunRequest) => Promise<TaskStartResult>;
  startAuditTask: (payload: AgentRunRequest) => Promise<TaskStartResult>;
  startAnalyticsTask: (payload: AgentRunRequest) => Promise<TaskStartResult>;
  startStyleAnalysisTask: (params: {
    payload: StyleAnalyzeRequest;
    newReference: StyleReference;
    onProfileCreated?: (profile: StyleProfile) => void;
  }) => Promise<TaskStartResult>;
  cancelTask: (kind: AgentTaskKind) => void;
  clearTaskMessages: (kind: AgentTaskKind) => void;
}

const AgentTaskContext = createContext<AgentTaskContextValue | null>(null);

export const AgentTaskProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { state, dispatch } = useStore();
  const stateRef = useRef(state);
  stateRef.current = state;
  const [tasks, setTasks] = useState<Record<AgentTaskKind, AgentTaskState>>(createInitialTasks);

  const controllersRef = useRef<Partial<Record<AgentTaskKind, AbortController>>>({});
  const runTokenRef = useRef<Record<AgentTaskKind, number>>({
    ideas: 0,
    audit: 0,
    analytics: 0,
    style_analysis: 0,
  });

  useEffect(() => attachWindowFocusStatusRefresh(), []);

  const cancelTask = useCallback((kind: AgentTaskKind) => {
    const controller = controllersRef.current[kind];
    if (controller) {
      controller.abort();
    }
  }, []);

  const clearTaskMessages = useCallback((kind: AgentTaskKind) => {
    setTasks((prev) => ({
      ...prev,
      [kind]: {
        ...prev[kind],
        error: undefined,
        statusMessage: undefined,
      },
    }));
  }, []);

  const runStandardAgentTask = useCallback(
    async (
      kind: 'ideas' | 'audit' | 'analytics',
      payload: AgentRunRequest,
      onSuccess: (result: AgentResult) => void
    ): Promise<TaskStartResult> => {
      if (controllersRef.current[kind]) {
        return {
          started: false,
          reason: 'duplicate',
          message: `Tugas ${TASK_META[kind].label} masih berjalan.`,
        };
      }

      const controller = new AbortController();
      controllersRef.current[kind] = controller;
      const token = ++runTokenRef.current[kind];
      // Label pemilik dicatat saat tugas dimulai, bukan saat selesai
      // (user bisa ganti profil di tengah jalan).
      const ownerLabel = currentProfileLabel(stateRef.current);

      setTasks((prev) => ({
        ...prev,
        [kind]: {
          ...prev[kind],
          status: 'running',
          startedAt: new Date().toISOString(),
          finishedAt: undefined,
          error: undefined,
          statusMessage: undefined,
        },
      }));

      try {
        const guard = await checkConfigAgainstServerPolicy(payload.config);
        if (controller.signal.aborted) {
          throw new DOMException(TASK_META[kind].cancelMsg, 'AbortError');
        }
        if (!guard.ok) {
          if (runTokenRef.current[kind] === token) {
            setTasks((prev) => ({
              ...prev,
              [kind]: {
                ...prev[kind],
                status: 'idle',
                finishedAt: undefined,
                error: guard.message,
                statusMessage: undefined,
              },
            }));
          }
          return { started: false, reason: 'policy_blocked', message: guard.message };
        }

        const result = await runAgent(payload, controller.signal);
        if (controller.signal.aborted) {
          throw new DOMException(TASK_META[kind].cancelMsg, 'AbortError');
        }
        // Lapis kedua di klien: gerbang audit Analis yang sama dengan
        // server (bukti angka, hierarki, ambang, anti karangan,
        // kesimpulan konsisten) sebelum hasil disimpan.
        if (kind === 'analytics') {
          const analystInput = (payload.input ?? {}) as {
            metricsText?: string;
            targetPlatform?: string;
            period?: string;
            houseThresholds?: AnalystGateFacts['houseThresholds'];
          };
          const analystViolation = analystGateViolation(
            result.output as AnalystOutput,
            {
              metricsText: analystInput.metricsText,
              targetPlatform: analystInput.targetPlatform,
              period: analystInput.period,
              houseThresholds: analystInput.houseThresholds,
              isMockSimulation: result.isMock,
            }
          );
          if (analystViolation) {
            throw new Error(
              `Analis Performa gagal: ${analystViolation} Jalankan ulang analisis performa.`
            );
          }
        }
        onSuccess({ ...result, profileLabel: result.profileLabel ?? ownerLabel });
        if (runTokenRef.current[kind] === token) {
          setTasks((prev) => ({
            ...prev,
            [kind]: {
              ...prev[kind],
              status: 'completed',
              finishedAt: new Date().toISOString(),
              lastResult: result,
              error: undefined,
              statusMessage: undefined,
            },
          }));
        }
        return { started: true };
      } catch (err) {
        const isAbort =
          controller.signal.aborted ||
          (err instanceof DOMException && err.name === 'AbortError') ||
          (err instanceof Error && err.name === 'AbortError');
        const message = isAbort
          ? TASK_META[kind].cancelMsg
          : err instanceof Error
          ? err.message
          : `Gagal menjalankan tugas ${TASK_META[kind].label}.`;

        if (runTokenRef.current[kind] === token) {
          setTasks((prev) => ({
            ...prev,
            [kind]: {
              ...prev[kind],
              status: isAbort ? 'cancelled' : 'failed',
              finishedAt: new Date().toISOString(),
              error: isAbort ? undefined : message,
              statusMessage: isAbort ? message : undefined,
            },
          }));
        }
        return { started: false, reason: 'failed', message };
      } finally {
        if (controllersRef.current[kind] === controller) {
          delete controllersRef.current[kind];
        }
      }
    },
    []
  );

  const startIdeasTask = useCallback(
    (payload: AgentRunRequest) =>
      runStandardAgentTask('ideas', payload, (result) => {
        dispatch({ type: 'SET_LAST_IDEAS', result });
      }),
    [dispatch, runStandardAgentTask]
  );

  const startAuditTask = useCallback(
    (payload: AgentRunRequest) =>
      runStandardAgentTask('audit', payload, (result) => {
        // Daftar video yang diaudit ikut disimpan ke riwayat agar hasil
        // audit lama tidak tertimpa tanpa jejak (audit D item 6).
        const input = (payload.input ?? {}) as { videos?: AuditVideoItem[] };
        dispatch({
          type: 'SET_LAST_AUDIT',
          result,
          ...(Array.isArray(input.videos) && input.videos.length > 0
            ? { videos: input.videos }
            : {}),
        });
      }),
    [dispatch, runStandardAgentTask]
  );

  const startAnalyticsTask = useCallback(
    (payload: AgentRunRequest) =>
      runStandardAgentTask('analytics', payload, (result) => {
        dispatch({ type: 'SET_LAST_ANALYSIS', result });
      }),
    [dispatch, runStandardAgentTask]
  );

  const startStyleAnalysisTask = useCallback(
    async (params: {
      payload: StyleAnalyzeRequest;
      newReference: StyleReference;
      onProfileCreated?: (profile: StyleProfile) => void;
    }): Promise<TaskStartResult> => {
      const kind: AgentTaskKind = 'style_analysis';
      if (controllersRef.current[kind]) {
        return {
          started: false,
          reason: 'duplicate',
          message: `Tugas ${TASK_META[kind].label} masih berjalan.`,
        };
      }

      const controller = new AbortController();
      controllersRef.current[kind] = controller;
      const token = ++runTokenRef.current[kind];
      const ownerLabel = currentProfileLabel(stateRef.current);
      const refId = params.newReference.id;

      setTasks((prev) => ({
        ...prev,
        [kind]: {
          ...prev[kind],
          status: 'running',
          startedAt: new Date().toISOString(),
          finishedAt: undefined,
          error: undefined,
          statusMessage: undefined,
          referenceId: refId,
        },
      }));

      let referenceAdded = false;
      try {
        const guard = await checkConfigAgainstServerPolicy(params.payload.config);
        if (controller.signal.aborted) {
          throw new DOMException(TASK_META[kind].cancelMsg, 'AbortError');
        }
        if (!guard.ok) {
          if (runTokenRef.current[kind] === token) {
            setTasks((prev) => ({
              ...prev,
              [kind]: {
                ...prev[kind],
                status: 'idle',
                finishedAt: undefined,
                error: guard.message,
                statusMessage: undefined,
              },
            }));
          }
          return { started: false, reason: 'policy_blocked', message: guard.message };
        }

        dispatch({
          type: 'ADD_STYLE_REFERENCE',
          reference: {
            ...params.newReference,
            profileLabel: params.newReference.profileLabel ?? ownerLabel,
          },
        });
        referenceAdded = true;

        const response = await analyzeStyle(
          params.payload,
          controller.signal,
          (progress) => {
            if (runTokenRef.current[kind] !== token) return;
            setTasks((prev) => ({
              ...prev,
              [kind]: {
                ...prev[kind],
                status: 'running',
                statusMessage: progress.message,
                referenceId: refId,
              },
            }));
          }
        );
        if (controller.signal.aborted) {
          throw new DOMException(TASK_META[kind].cancelMsg, 'AbortError');
        }
        // Lapis kedua di klien: gerbang audit Analis Gaya yang sama
        // dengan server sebelum profil gaya disimpan.
        const ref = params.payload.reference;
        const capabilities =
          PROVIDER_CAPABILITIES[params.payload.config.providerId];
        const styleViolation = styleAnalystGateViolation(
          response.result.output as StyleAnalystOutput,
          {
            referenceType: ref.referenceType,
            youtubeUrl: ref.youtubeUrl,
            descriptionText: ref.descriptionText,
            note: ref.note,
            localMetrics: ref.localMetrics,
            frameCountProvided: ref.framesBase64?.length ?? 0,
            imageCountProvided: ref.imagesBase64?.length ?? 0,
            hasVisualEvidence: Boolean(
              ((ref.framesBase64?.length ?? 0) > 0 ||
                (ref.imagesBase64?.length ?? 0) > 0) &&
                capabilities?.image
            ) || Boolean(ref.youtubeUrl && capabilities?.video),
            isMockSimulation: response.result.isMock,
          }
        );
        if (styleViolation) {
          throw new Error(
            `Analis Gaya Visual gagal: ${styleViolation} Jalankan ulang analisis gaya.`
          );
        }
        dispatch({ type: 'UPDATE_STYLE_REFERENCE', id: refId, patch: { status: 'analyzed' } });
        dispatch({
          type: 'UPSERT_STYLE_PROFILE',
          profile: {
            ...response.profile,
            profileLabel: response.profile.profileLabel ?? ownerLabel,
          },
        });
        params.onProfileCreated?.(response.profile);

        if (runTokenRef.current[kind] === token) {
          const msg = `Profil gaya "${response.profile.name}" berhasil dibuat${
            response.result.isMock ? ' (Simulasi Mock)' : ''
          }.`;
          setTasks((prev) => ({
            ...prev,
            [kind]: {
              ...prev[kind],
              status: 'completed',
              finishedAt: new Date().toISOString(),
              lastResult: response,
              error: undefined,
              statusMessage: msg,
              referenceId: refId,
            },
          }));
        }
        return { started: true };
      } catch (err) {
        const isAbort =
          controller.signal.aborted ||
          (err instanceof DOMException && err.name === 'AbortError') ||
          (err instanceof Error && err.name === 'AbortError');

        if (referenceAdded) {
          if (isAbort) {
            dispatch({ type: 'REMOVE_STYLE_REFERENCE', id: refId });
          } else {
            dispatch({ type: 'UPDATE_STYLE_REFERENCE', id: refId, patch: { status: 'failed' } });
          }
        }

        const message = isAbort
          ? TASK_META[kind].cancelMsg
          : err instanceof Error
          ? err.message
          : 'Gagal menganalisis referensi gaya.';

        if (runTokenRef.current[kind] === token) {
          setTasks((prev) => ({
            ...prev,
            [kind]: {
              ...prev[kind],
              status: isAbort ? 'cancelled' : 'failed',
              finishedAt: new Date().toISOString(),
              error: isAbort ? undefined : message,
              statusMessage: isAbort ? message : undefined,
              referenceId: refId,
            },
          }));
        }
        return { started: false, reason: 'failed', message };
      } finally {
        if (controllersRef.current[kind] === controller) {
          delete controllersRef.current[kind];
        }
      }
    },
    [dispatch]
  );

  const runningTasks = (Object.values(tasks) as AgentTaskState[]).filter(
    (t) => t.status === 'running'
  );

  return (
    <AgentTaskContext.Provider
      value={{
        tasks,
        runningTasks,
        startIdeasTask,
        startAuditTask,
        startAnalyticsTask,
        startStyleAnalysisTask,
        cancelTask,
        clearTaskMessages,
      }}
    >
      {children}
    </AgentTaskContext.Provider>
  );
};

export function useAgentTask(): AgentTaskContextValue {
  const ctx = useContext(AgentTaskContext);
  if (!ctx) {
    throw new Error('useAgentTask harus dipanggil di dalam <AgentTaskProvider>.');
  }
  return ctx;
}

export function useOptionalAgentTask(): AgentTaskContextValue | null {
  return useContext(AgentTaskContext);
}
