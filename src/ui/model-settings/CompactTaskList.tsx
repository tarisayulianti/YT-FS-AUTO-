import React from 'react';
import { ChevronRight } from 'lucide-react';
import { evaluateModelPolicy } from '../../../shared/modelPolicy';
import { DEFAULT_TTS_CONFIG } from '../../state/defaults';
import { describeModel } from '../modelDisplay';
import {
  isCatalogProvider,
  productionProviders,
  taskName,
  type TaskRef,
} from './taskModel';
import type { ModelSettingsController } from './useModelSettings';

export type TaskStatus = 'ok' | 'empty' | 'problem';

export interface CompactTask {
  ref: TaskRef;
  key: string;
  name: string;
  providerId: string;
  model: string;
  status: TaskStatus;
  statusNote: string;
  note?: string;
}

const TEXT_TASKS = [
  'researcher',
  'scriptwriter',
  'visual',
  'packaging',
  'compliance',
  'orchestrator',
] as const;
const SUPPORT_TASKS = ['analyst', 'style_analyst'] as const;
const AUDIO_SLOTS = ['elevenlabs_dialogue', 'elevenlabs_sfx', 'elevenlabs_music'] as const;

function providerKnownUnavailable(c: ModelSettingsController, providerId: string): boolean {
  if (!c.statusData) return false;
  if (providerId === 'elevenlabs') return !c.statusData.elevenLabs?.keyConfigured;
  const info = c.statusData.providers.find((p) => p.id === providerId);
  return Boolean(info && !info.available);
}

function policyRejected(
  c: ModelSettingsController,
  providerId: string,
  model: string
): boolean {
  if (!model.trim() || !c.statusData) return false;
  const info = c.statusData.providers.find((p) => p.id === providerId);
  if (!info?.modelPolicy) return false;
  const freeIds = isCatalogProvider(providerId)
    ? c.providerCatalogs[providerId]?.models.filter((m) => m.isFree).map((m) => m.id)
    : undefined;
  return !evaluateModelPolicy(info.modelPolicy, providerId as never, model.trim(), freeIds).allowed;
}

function taskStatus(
  c: ModelSettingsController,
  providerId: string,
  model: string,
  extraProblem?: string
): { status: TaskStatus; statusNote: string } {
  if (extraProblem) return { status: 'problem', statusNote: extraProblem };
  if (!model.trim()) return { status: 'empty', statusNote: 'Belum diatur' };
  if (providerKnownUnavailable(c, providerId)) {
    return { status: 'problem', statusNote: 'Provider belum terhubung' };
  }
  if (policyRejected(c, providerId, model)) {
    return { status: 'problem', statusNote: 'Model ditolak server' };
  }
  return { status: 'ok', statusNote: 'Siap' };
}

export function buildCompactTasks(c: ModelSettingsController): {
  text: CompactTask[];
  support: CompactTask[];
  production: CompactTask[];
} {
  const agentTask = (agentId: string): CompactTask | null => {
    const cfg = c.state.modelConfigs.find((x) => x.agentId === agentId);
    if (!cfg) return null;
    const extra =
      c.sameCheckerAndWriter && cfg.agentId === 'compliance'
        ? 'Sama dengan Penulis — bedakan modelnya'
        : undefined;
    return {
      ref: { kind: 'agent', agentId: cfg.agentId },
      key: `agent-${cfg.agentId}`,
      name: taskName({ kind: 'agent', agentId: cfg.agentId }),
      providerId: cfg.providerId,
      model: cfg.model,
      note: extra,
      ...taskStatus(c, cfg.providerId, cfg.model, extra),
    };
  };
  const productionTask = (slotId: string): CompactTask | null => {
    const slot = (c.state.productionModelConfigs ?? []).find((s) => s.slotId === slotId);
    if (!slot) return null;
    const legacy = productionProviders(slot).legacy;
    const extra = legacy ? 'Data lama tidak cocok untuk slot ini' : undefined;
    return {
      ref: { kind: 'production', slotId: slot.slotId },
      key: `production-${slot.slotId}`,
      name: taskName({ kind: 'production', slotId: slot.slotId }),
      providerId: slot.providerId,
      model: slot.model,
      note: slot.slotId === 'image_to_video' ? 'belum ada eksekutor' : extra,
      ...taskStatus(c, slot.providerId, slot.model, extra),
    };
  };
  const tts = c.state.ttsConfig ?? DEFAULT_TTS_CONFIG;
  const compact = (tasks: (CompactTask | null)[]) =>
    tasks.filter((t): t is CompactTask => t !== null);
  return {
    text: compact(TEXT_TASKS.map(agentTask)),
    support: compact(SUPPORT_TASKS.map(agentTask)),
    production: [
      ...compact([
        productionTask('keyframe'),
        productionTask('image_to_video'),
        ...AUDIO_SLOTS.map(productionTask),
      ]),
      {
        ref: { kind: 'narration' },
        key: 'narration',
        name: taskName({ kind: 'narration' }),
        providerId: tts.providerId,
        model: tts.model,
        ...taskStatus(c, tts.providerId, tts.model),
      },
    ],
  };
}

const DOT: Record<TaskStatus, string> = {
  ok: 'bg-emerald-400',
  empty: 'bg-amber-400',
  problem: 'bg-rose-500',
};
const DOT_LABEL: Record<TaskStatus, string> = {
  ok: 'siap',
  empty: 'belum diatur',
  problem: 'bermasalah',
};

const TaskRow: React.FC<{
  c: ModelSettingsController;
  task: CompactTask;
  onOpen: (ref: TaskRef) => void;
}> = ({ c, task, onOpen }) => {
  const display = describeModel(
    task.providerId,
    task.model,
    c.catalogEntryFor(task.providerId, task.model)
  );
  const modelTest = c.modelTests[task.key];
  const testNote =
    modelTest && modelTest.model === task.model
      ? modelTest.state === 'fail'
        ? 'tes model gagal'
        : modelTest.state === 'testing'
          ? 'mengetes model…'
          : 'tes model berhasil'
      : undefined;
  const note = task.note ?? testNote ?? (task.status !== 'ok' ? task.statusNote : undefined);
  return (
    <button
      type="button"
      aria-label={`Buka pengaturan ${task.name}`}
      data-task-status={task.status}
      onClick={() => onOpen(task.ref)}
      className="flex h-7 w-full items-center gap-1.5 px-2 text-left hover:bg-slate-900"
    >
      <span
        aria-hidden="true"
        className={`h-1.5 w-1.5 shrink-0 rounded-full ${DOT[task.status]}`}
      />
      <span className="sr-only">({DOT_LABEL[task.status]})</span>
      <span className="w-28 shrink-0 truncate text-xs font-medium text-slate-100 sm:w-36">
        {task.name}
      </span>
      <span className="min-w-0 flex-1 truncate text-[11px] text-slate-400">
        {display.rawId ? display.name : 'Belum diatur'}
        {note && (
          <span className={task.status === 'problem' || modelTest?.state === 'fail' ? 'text-rose-300' : modelTest?.state === 'ok' ? 'text-emerald-300' : 'text-amber-200'}>
            {' '}· {note}
          </span>
        )}
      </span>
      {display.costLabel && (
        <span className="shrink-0 rounded border border-slate-700 px-1 text-[9px] leading-4 text-slate-400">
          {display.costLabel}
        </span>
      )}
      <ChevronRight className="h-3 w-3 shrink-0 text-slate-600" aria-hidden="true" />
    </button>
  );
};

const Group: React.FC<{
  c: ModelSettingsController;
  title: string;
  tasks: CompactTask[];
  onOpen: (ref: TaskRef) => void;
}> = ({ c, title, tasks, onOpen }) => (
  <section aria-label={title}>
    <h3 className="px-2 pb-0.5 pt-2 text-[10px] font-semibold uppercase tracking-wide text-slate-500">
      {title}
    </h3>
    <div className="divide-y divide-slate-800/60">
      {tasks.map((task) => (
        <TaskRow key={task.key} c={c} task={task} onOpen={onOpen} />
      ))}
    </div>
  </section>
);

/**
 * Layar 2 — Model: daftar tugas ringkas, klik tugas untuk cari+pilih model.
 * Setiap model yang diganti langsung dites satu-satu.
 */
export const CompactTaskList: React.FC<{
  c: ModelSettingsController;
  onOpen: (ref: TaskRef) => void;
}> = ({ c, onOpen }) => {
  const tasks = buildCompactTasks(c);
  return (
    <div className="rounded-md border border-slate-800">
      <Group c={c} title="Teks" tasks={tasks.text} onOpen={onOpen} />
      <Group c={c} title="Pendukung" tasks={tasks.support} onOpen={onOpen} />
      <Group c={c} title="Produksi" tasks={tasks.production} onOpen={onOpen} />
      <div className="h-1" />
    </div>
  );
};
