import React, { useState } from 'react';
import { PlugZap, SlidersHorizontal } from 'lucide-react';
import { AgentDetail } from '../model-settings/AgentDetail';
import { ConnectionScreen } from '../model-settings/ConnectionScreen';
import { NarrationDetail } from '../model-settings/NarrationDetail';
import { CompactTaskList } from '../model-settings/CompactTaskList';
import { ProductionDetail } from '../model-settings/ProductionDetail';
import type { TaskRef } from '../model-settings/taskModel';
import { useModelSettings } from '../model-settings/useModelSettings';

/**
 * Pengaturan Model dua layar saja:
 * 1) Koneksi — hubungkan/putuskan provider dengan kunci API.
 * 2) Model — pilih model per tugas; setiap ganti model langsung dites
 *    satu-satu saat itu juga. Tidak ada atur borongan.
 */
export const ModelSettings: React.FC = () => {
  const c = useModelSettings();
  const [screen, setScreen] = useState<'connection' | 'model'>('connection');
  const [selected, setSelected] = useState<TaskRef | null>(null);
  const closeTask = () => setSelected(null);

  const tabBtn = (active: boolean) =>
    `inline-flex items-center gap-1.5 rounded px-2.5 py-1 text-xs font-semibold ${
      active
        ? 'bg-sky-500/20 text-sky-100'
        : 'text-slate-400 hover:bg-slate-800 hover:text-slate-200'
    }`;

  return (
    <div className="mx-auto max-w-3xl">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-base font-bold text-slate-50">Pengaturan Model</h2>
          <p className="text-xs text-slate-400">
            {screen === 'connection'
              ? 'Hubungkan provider dulu, lalu pilih modelnya.'
              : 'Klik tugas untuk ganti model. Setiap model yang diganti langsung dites. Tersimpan otomatis.'}
          </p>
        </div>
        <div
          role="tablist"
          aria-label="Layar Pengaturan Model"
          className="flex shrink-0 gap-1 rounded-md border border-slate-700 p-0.5"
        >
          <button
            type="button"
            role="tab"
            aria-selected={screen === 'connection'}
            onClick={() => setScreen('connection')}
            className={tabBtn(screen === 'connection')}
          >
            <PlugZap className="h-3.5 w-3.5" aria-hidden="true" /> Koneksi
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={screen === 'model'}
            onClick={() => setScreen('model')}
            className={tabBtn(screen === 'model')}
          >
            <SlidersHorizontal className="h-3.5 w-3.5" aria-hidden="true" /> Model
          </button>
        </div>
      </div>

      {screen === 'connection' ? (
        <ConnectionScreen c={c} />
      ) : (
        <CompactTaskList c={c} onOpen={setSelected} />
      )}

      {selected?.kind === 'agent' && (
        <AgentDetail c={c} agentId={selected.agentId} onBack={closeTask} />
      )}
      {selected?.kind === 'production' && (
        <ProductionDetail c={c} slotId={selected.slotId} onBack={closeTask} />
      )}
      {selected?.kind === 'narration' && (
        <NarrationDetail c={c} onBack={closeTask} />
      )}
    </div>
  );
};
